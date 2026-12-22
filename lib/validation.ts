export type LeadInput = {
  customerName: string;
  mobile: string;
  city: string;
  serviceCode: string;
  description: string;
};

export type ValidationResult =
  | { ok: true; value: LeadInput }
  | { ok: false; errors: Record<string, string> };

const SERVICE_CODES = new Set(['SERVICE_1', 'SERVICE_2', 'SERVICE_3']);

export function validateLeadInput(raw: unknown): ValidationResult {
  const body = (raw ?? {}) as Record<string, unknown>;
  const errors: Record<string, string> = {};

  const customerName = String(body.customerName ?? '').trim();
  const mobileRaw = String(body.mobile ?? '').trim();
  const city = String(body.city ?? '').trim();
  const serviceCode = String(body.serviceCode ?? '').trim();
  const description = String(body.description ?? '').trim();

  if (customerName.length < 2 || customerName.length > 120) {
    errors.customerName = 'Enter the customer name (2-120 characters).';
  }

  const digits = mobileRaw.replace(/[^0-9]/g, '');
  if (digits.length < 10 || digits.length > 15) {
    errors.mobile = 'Enter a valid mobile number (10-15 digits).';
  }

  if (city.length < 2 || city.length > 80) {
    errors.city = 'Enter the city (2-80 characters).';
  }

  if (!SERVICE_CODES.has(serviceCode)) {
    errors.serviceCode = 'Choose a service type.';
  }

  if (description.length < 10 || description.length > 2000) {
    errors.description = 'Describe the requirement (10-2000 characters).';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      customerName,
      mobile: digits,
      city,
      serviceCode,
      description,
    },
  };
}
