export function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
    minute: "2-digit",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) bag[part.type] = part.value;
  return {
    hour: Number(bag.hour),
    minute: bag.minute ?? "00",
    weekday: bag.weekday ?? "",
    month: bag.month ?? "",
    day: Number(bag.day),
  };
}

export function daypart(hour: number): "morning" | "afternoon" | "evening" | "night" {
  if (hour < 5 || hour >= 21) return "night";
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

export function clockLabel(iso: string) {
  const match = /T(\d{2}):(\d{2})/.exec(iso);
  if (!match) return iso;
  let hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? "p.m." : "a.m.";
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${suffix}`;
}

export function season(month: string): "winter" | "spring" | "summer" | "fall" {
  if (month === "December" || month === "January" || month === "February") return "winter";
  if (month === "March" || month === "April" || month === "May") return "spring";
  if (month === "June" || month === "July" || month === "August") return "summer";
  return "fall";
}

export function spokenClock(date: Date, timeZone: string) {
  const zone = zonedParts(date, timeZone);
  const hour12 = zone.hour % 12 || 12;
  const part = daypart(zone.hour);
  const when = part === "night" ? "at night" : `in the ${part}`;
  if (zone.minute === "00") return `It's ${hour12} o'clock ${when}`;
  return `It's ${hour12}:${zone.minute} ${when}`;
}
