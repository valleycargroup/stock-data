import type { FieldErrors, FieldError } from "react-hook-form";

const findFirstErrorPath = (errors: FieldErrors, prefix = ""): string | null => {
  for (const key of Object.keys(errors)) {
    const value = errors[key] as FieldError | FieldErrors | undefined;
    if (!value) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if ("message" in value) {
      return path;
    }
    const nested = findFirstErrorPath(value as FieldErrors, path);
    if (nested) return nested;
  }
  return null;
};

export const scrollToFirstError = (errors: FieldErrors): void => {
  const path = findFirstErrorPath(errors);
  if (!path) return;
  const fieldName = path.split(".")[0];
  const selectors = [
    `[name="${fieldName}"]`,
    `#${fieldName}`,
    `[data-field="${fieldName}"]`,
  ];
  const element = selectors
    .map((selector) => document.querySelector(selector))
    .find((el) => el) as HTMLElement | null;

  if (!element) return;
  element.scrollIntoView({ behavior: "smooth", block: "center" });
  if (typeof element.focus === "function") {
    element.focus();
  }
};

export const getFirstErrorMessage = (errors: FieldErrors): string | null => {
  const path = findFirstErrorPath(errors);
  if (!path) return null;
  const parts = path.split(".");
  let current: any = errors;
  for (const part of parts) {
    if (!current) return null;
    current = current[part];
  }
  const message = current && typeof current.message === "string" ? current.message : null;
  return message ?? null;
};
