// Use the shop's date even when a visitor is outside India. Work in UTC
// after converting to IST so local DST cannot change a delivery date.
const DAY = 86_400_000;
const format = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function deliveryWindowText(from: Date = new Date()): string {
  const today = Math.floor((from.getTime() + 330 * 60_000) / DAY) * DAY;
  function estimate(handling: number, transit: number) {
    let date = today;
    while (handling > 0) {
      date += DAY;
      if (new Date(date).getUTCDay() !== 0) handling--;
    }
    // Only dispatch skips Sunday. Transit is in calendar days.
    return format.format(date + transit * DAY);
  }
  return `${estimate(1, 4)} – ${estimate(3, 6)}`;
}
