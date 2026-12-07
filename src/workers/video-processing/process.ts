import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Environment } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { audit } from '../../modules/audit/audit.service';

export function runProcess(
  command: string,
  args: string[],
  timeout: number,
  onProgress?: (text: string) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
      },
    });
    let output = '';
    let tooLarge = false;
    child.stdout.on('data', (chunk: Buffer) => {
      onProgress?.(chunk.toString());
      if (!onProgress) {
        if (output.length + chunk.length > 1024 * 1024) {
          tooLarge = true;
          child.kill('SIGKILL');
        } else output += chunk.toString();
      }
    });
    child.stderr.resume(); // Never expose filesystem paths or ffmpeg diagnostics to clients.
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 && !tooLarge
        ? resolve(output)
        : reject(new Error('Media tool failed or timed out')),
    );
  });
}

export function validSignature(bytes: Buffer, mime: string): boolean {
  if (mime === 'video/mp4' || mime === 'video/quicktime')
    return bytes.subarray(4, 8).toString() === 'ftyp';
  if (mime === 'video/webm' || mime === 'video/x-matroska')
    return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mime === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (mime === 'image/png')
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === 'image/webp')
    return (
      bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
    );
  return false;
}

export async function processAsset(
  db: PrismaService,
  storage: StorageService,
  env: Environment,
  assetId: string,
  attempt: number,
  progress: (value: number) => Promise<void>,
) {
  const runId = randomUUID();
  const asset = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${assetId}::uuid FOR UPDATE`;
    const current = await tx.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
    if (
      current.processingStatus === 'READY' ||
      current.cleanupAt ||
      current.processingAttempt !== attempt
    )
      return null;
    if (current.processingStatus === 'UPLOADING') throw new Error('Upload is incomplete');
    await tx.mediaAsset.update({
      where: { id: current.id },
      data: {
        processingStatus: 'PROCESSING',
        processingRunId: runId,
        processingError: null,
        processingProgress: 1,
      },
    });
    return current;
  });
  if (!asset) return;
  const directory = await mkdtemp(join(tmpdir(), 'academy-'));
  const input = join(directory, 'source');
  const outputPrefix = `media/${asset.id}/outputs/${runId}`;
  try {
    if (asset.processingRunId)
      await storage.removePrefix(`media/${asset.id}/outputs/${asset.processingRunId}/`);
    await db.mediaAsset.updateMany({
      where: { id: asset.id, processingRunId: runId },
      data: { storedBytes: 0n },
    });
    const disk = await statfs(directory, { bigint: true });
    if (disk.bavail * disk.bsize < asset.sizeBytes * 3n + 536870912n)
      throw new Error('Insufficient worker scratch space');
    const object = await storage.get(asset.storageKey);
    if (!(object.Body instanceof Readable)) throw new Error('Source unavailable');
    let size = 0;
    let signature = Buffer.alloc(0);
    const checksum = createHash('sha256');
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > Number(asset.sizeBytes) || size > env.MAX_UPLOAD_BYTES)
          return callback(new Error('Source exceeds limit'));
        if (signature.length < 32)
          signature = Buffer.concat([signature, chunk.subarray(0, 32 - signature.length)]);
        checksum.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(object.Body, meter, createWriteStream(input));
    if (size !== Number(asset.sizeBytes)) throw new Error('Source size mismatch');
    await db.mediaAsset.update({
      where: { id: asset.id },
      data: { checksum: checksum.digest('hex') },
    });
    if (!validSignature(signature, asset.mimeType)) throw new Error('Invalid file signature');
    const raw = await runProcess(
      env.FFPROBE_PATH,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-show_format',
        '-show_streams',
        '-of',
        'json',
        input,
      ],
      60000,
    );
    const probe = JSON.parse(raw) as {
      format: { duration?: string };
      streams: { codec_type: string; width?: number; height?: number }[];
    };
    const video = probe.streams.find((s) => s.codec_type === 'video');
    if (!video || !video.width || !video.height || video.width * video.height > 33_177_600)
      throw new Error('Invalid or oversized video stream');
    const duration = Number(probe.format.duration);
    if (asset.kind === 'VIDEO' && (!Number.isFinite(duration) || duration <= 0 || duration > 86400))
      throw new Error('Invalid duration');
    const thumb = join(directory, 'thumbnail.jpg');
    await runProcess(
      env.FFMPEG_PATH,
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-threads',
        '2',
        '-i',
        input,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        '-update',
        '1',
        '-y',
        thumb,
      ],
      60000,
    );
    let playbackKey: string | null = null;
    if (asset.kind === 'VIDEO') {
      const manifest = join(directory, 'index.m3u8');
      let lastUpdate = 0;
      let progressWrites = Promise.resolve();
      await runProcess(
        env.FFMPEG_PATH,
        [
          '-nostdin',
          '-v',
          'error',
          '-protocol_whitelist',
          'file',
          '-threads',
          '2',
          '-i',
          input,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-vf',
          "scale='min(1280,iw)':-2",
          '-c:v',
          'libx264',
          '-threads',
          '2',
          '-preset',
          'fast',
          '-crf',
          '23',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-ac',
          '2',
          '-force_key_frames',
          'expr:gte(t,n_forced*6)',
          '-f',
          'hls',
          '-hls_time',
          '6',
          '-hls_playlist_type',
          'vod',
          '-hls_segment_filename',
          join(directory, 'segment-%06d.ts'),
          '-progress',
          'pipe:1',
          '-nostats',
          '-y',
          manifest,
        ],
        env.WORKER_TIMEOUT_MS,
        (text) => {
          const match = /out_time_us=(\d+)/.exec(text);
          if (!match || Date.now() - lastUpdate < 1000) return;
          lastUpdate = Date.now();
          const value = Math.min(
            80,
            Math.max(2, Math.round((Number(match[1]) / 1e6 / duration) * 80)),
          );
          progressWrites = progressWrites
            .then(async () => {
              await progress(value);
              await db.mediaAsset.updateMany({
                where: {
                  id: asset.id,
                  processingAttempt: attempt,
                  processingRunId: runId,
                  processingStatus: 'PROCESSING',
                },
                data: { processingProgress: value },
              });
            })
            .catch(() => undefined);
        },
      );
      await progressWrites;
      playbackKey = `${outputPrefix}/hls/index.m3u8`;
    }
    let storedBytes = 0;
    const outputFiles = (await readdir(directory)).filter((name) => name !== 'source');
    const totalOutputBytes = (
      await Promise.all(outputFiles.map(async (name) => (await stat(join(directory, name))).size))
    ).reduce((sum, n) => sum + n, 0);
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(7613301)::text AS locked`;
      const usage = await tx.mediaAsset.aggregate({ _sum: { sizeBytes: true, storedBytes: true } });
      if (
        (usage._sum.sizeBytes ?? 0n) + (usage._sum.storedBytes ?? 0n) + BigInt(totalOutputBytes) >
        BigInt(env.STORAGE_QUOTA_BYTES)
      )
        throw new Error('Processed output exceeds quota');
      const claimed = await tx.mediaAsset.updateMany({
        where: { id: asset.id, processingRunId: runId },
        data: { storedBytes: BigInt(totalOutputBytes) },
      });
      if (!claimed.count) throw new Error('Processing superseded');
    });
    for (const name of outputFiles) {
      if (name === 'source') continue;
      const file = join(directory, name);
      const bytes = (await stat(file)).size;
      storedBytes += bytes;
      const key =
        name === 'thumbnail.jpg' ? `${outputPrefix}/thumbnail.jpg` : `${outputPrefix}/hls/${name}`;
      await storage.put(
        key,
        createReadStream(file),
        name.endsWith('.m3u8')
          ? 'application/vnd.apple.mpegurl'
          : name.endsWith('.ts')
            ? 'video/mp2t'
            : 'image/jpeg',
        bytes,
      );
      const percent = Math.min(95, 80 + Math.round((storedBytes / Number(asset.sizeBytes)) * 10));
      await progress(percent);
      await db.mediaAsset.updateMany({
        where: { id: asset.id, processingRunId: runId },
        data: { processingProgress: percent },
      });
    }
    await db.$transaction(async (tx) => {
      // Lesson lock precedes media lock, matching admin replacement order.
      const pending = await tx.lesson.findFirst({
        where: { pendingMediaAssetId: asset.id, deletedAt: null },
      });
      if (pending)
        await tx.$queryRaw`SELECT id FROM "Lesson" WHERE id = ${pending.id}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "MediaAsset" WHERE id = ${asset.id}::uuid FOR UPDATE`;
      const current = await tx.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } });
      if (
        current.cleanupAt ||
        current.processingAttempt !== attempt ||
        current.processingRunId !== runId
      )
        throw new Error('Processing superseded');
      await tx.mediaAsset.update({
        where: { id: asset.id },
        data: {
          processingStatus: 'READY',
          processingProgress: 100,
          processingError: null,
          playbackKey,
          thumbnailKey: `${outputPrefix}/thumbnail.jpg`,
          durationSeconds: asset.kind === 'VIDEO' ? duration : null,
          storedBytes: BigInt(storedBytes),
        },
      });
      const swapped = await tx.lesson.updateMany({
        where: { pendingMediaAssetId: asset.id, deletedAt: null },
        data: { mediaAssetId: asset.id, pendingMediaAssetId: null },
      });
      if (swapped.count)
        await audit(tx, null, 'VIDEO_REPLACEMENT_COMPLETE', 'MediaAsset', asset.id);
    });
    await progress(100).catch(() => undefined);
  } catch (error) {
    const finalized = await db.mediaAsset.findUnique({ where: { id: asset.id } });
    if (finalized?.processingStatus === 'READY' && finalized.processingRunId === runId) return;
    await db.mediaAsset.updateMany({
      where: {
        id: asset.id,
        processingStatus: { not: 'READY' },
        processingAttempt: attempt,
        processingRunId: runId,
      },
      data: {
        processingStatus: 'FAILED',
        processingError: 'Media processing failed. Verify file format and retry.',
        processingProgress: 0,
        storedBytes: 0n,
      },
    });
    await storage.removePrefix(`${outputPrefix}/`).catch(() => undefined);
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
