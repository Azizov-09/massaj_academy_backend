import { BadRequestException } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

export function normalizePhone(value: string): string {
  const phone = parsePhoneNumberFromString(value.trim(), 'UZ');
  if (!phone?.isValid()) throw new BadRequestException('Invalid phone number');
  return phone.number;
}
