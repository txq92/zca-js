// All schedule inputs use the Vietnamese civil calendar, independent of host timezone.
const dayMs = 86400000;
const offset = 7 * 3600000;
export function intervalTimes(from, to, minutes) {
    const parse = (value) => {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw Error("Nhập giờ bắt đầu và kết thúc.");
        const [h, m] = value.split(":").map(Number);
        return h * 60 + m;
    };
    const first = parse(from),
        last = parse(to);
    if (last < first) throw Error("Giờ kết thúc phải từ giờ bắt đầu trở đi trong cùng ngày.");
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
        throw Error("Khoảng cách phải từ 1 đến 1440 phút.");
    const slots = [];
    for (let t = first; t <= last; t += minutes) {
        slots.push(String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"));
    }
    return slots;
}
function midnight(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("Ngày không hợp lệ.");
    const ms = Date.parse(value + "T00:00:00Z");
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw Error("Ngày không hợp lệ.");
    return ms;
}
export function normalizeRule({ mode, start, end = "", days, times }) {
    if (!["daily", "weekly"].includes(mode)) throw Error("Chọn kiểu lặp.");
    const first = midnight(start);
    if (end !== "" && midnight(end) < first) throw Error("Ngày kết thúc phải từ ngày bắt đầu trở đi.");
    if (mode === "daily") days = [1, 2, 3, 4, 5, 6, 0];
    if (!Array.isArray(days) || !days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
        throw Error("Chọn ít nhất một thứ trong tuần.");
    if (
        !Array.isArray(times) ||
        !times.length ||
        times.some((t) => typeof t !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))
    )
        throw Error("Nhập đủ giờ và phút cho từng khung giờ.");
    if (new Set(times).size !== times.length) throw Error("Các giờ gửi không được trùng nhau.");
    return { mode, start, end, days: [...new Set(days)], times: [...times].sort() };
}

// Strictly after the cursor. Include next week's same weekday when today's slots are exhausted.
export function nextAt(rule, after) {
    const start = Math.max(midnight(rule.start), Math.floor((after + offset) / dayMs) * dayMs);
    const end = rule.end ? midnight(rule.end) : Infinity;
    for (let day = start; day <= start + 7 * dayMs && day <= end; day += dayMs) {
        if (!rule.days.includes(new Date(day).getUTCDay())) continue;
        for (const time of rule.times) {
            const [hour, minute] = time.split(":").map(Number);
            const at = day - offset + (hour * 60 + minute) * 60000;
            if (at > after) return at;
        }
    }
    return null;
}
