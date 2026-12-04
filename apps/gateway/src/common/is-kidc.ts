import { isValidKidc } from '@rr/shared';
import { ValidateBy, type ValidationOptions } from 'class-validator';

/** Example KIDC for API docs (seed person C). */
export const KIDC_EXAMPLE = '1760895687';
export const KIDC_DESCRIPTION = 'KIDC (prototype, NSPI 2017–2026): 10 digits, reserved digit 1 or 9, 8 random digits, Mod 11 check digit';

/** class-validator: a KIDC with a valid Mod 11 check digit. */
export function IsKidc(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    { name: 'isKidc', validator: { validate: (v: unknown) => isValidKidc(v), defaultMessage: () => '$property must be a valid KIDC (10 digits, Mod 11 check digit)' } },
    options,
  );
}
