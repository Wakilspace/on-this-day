export const APOD_START = "1995-06-16";

export function isIsoDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}

// NASA publishes each APOD on US Eastern time, so "today" for APOD is today in New York.
// (Someone in Lagos at 00:30 is already on the next day, which NASA hasn't published yet.)
export function todayInNewYork() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD
}
