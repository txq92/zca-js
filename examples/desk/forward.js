const vietnamTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
});

export function formatForward(source, account) {
    const sender = source.own ? account : source.name;
    const { hour, minute, day, month, year } = Object.fromEntries(
        vietnamTime.formatToParts(source.time).map(({ type, value }) => [type, value]),
    );
    return [
        "👤 Người gửi: " + sender,
        `🕐 Thời gian: ${hour}:${minute} ngày ${day}/${month}/${year}`,
        "─────────────",
        source.text,
    ].join("\n");
}
