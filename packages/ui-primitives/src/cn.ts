import { clsx, type ClassValue } from "clsx";

/** Join conditional class names. One helper for every package and the app. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}
