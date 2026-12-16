import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ThreadType } from "zca-js";
import { normalizeRule, nextAt } from "./recurrence.js";

export function validate(draft, groups) {
    const { ids } = draft;
    if (
        !Array.isArray(ids) ||
        !ids.length ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !groups.some((g) => g.id === id))
    )
        throw Error("Invalid recipients");
    return validateContent(draft);
}

export function validateContent({ text, images }) {
    if (
        typeof text !== "string" ||
        text.length > 4000 ||
        !Array.isArray(images) ||
        images.length > 20 ||
        (!images.length && !text.trim())
    )
        throw Error("Invalid draft");
    return images.map((img, i) => {
        const match = /^data:image\/(png|jpeg|webp);base64,/.exec(img.src);
        if (!match || ![img.width, img.height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384))
            throw Error("Invalid image");
        const data = Buffer.from(img.src.slice(match[0].length), "base64");
        if (!data.length || data.length > 5242880) throw Error("Invalid image size");
        return {
            data,
            filename: "ban-tin-" + (i + 1) + "." + match[1],
            metadata: { totalSize: data.length, width: img.width, height: img.height },
        };
    });
}

export async function send(s, draft) {
    if (s.busy || !s.live) throw Error("Unavailable");
    const photos = validate(draft, s.groups);
    const limit = Number(s.api.getContext?.().settings?.features?.sharefile?.max_file ?? 20);
    if (!Number.isInteger(limit) || limit <= 0) throw Error("Invalid album limit");
    const results = [];
    s.busy = true;
    try {
        for (const id of draft.ids) {
            if (!s.live) break;
            let ok = true;
            try {
                for (let start = 0; start < Math.max(1, photos.length); start += limit) {
                    const batch = photos.slice(start, start + limit);
                    const msg = start === 0 ? draft.text : "";
                    const result = await s.api.sendMessage(
                        { msg, attachments: batch.length ? batch : undefined },
                        id,
                        ThreadType.Group,
                    );
                    const needsText = batch.length !== 1 && msg.length > 0;
                    ok =
                        (!needsText || !!result.message?.msgId) &&
                        (!batch.length ||
                            (result.attachment?.length === batch.length &&
                                Array.from(result.attachment).every((a) => a?.msgId)));
                    if (!ok) break;
                }
            } catch {
                ok = false;
                /* A text or image may already have been delivered. */
            }
            results.push({ id, ok });
        }
        return { results };
    } finally {
        s.busy = false;
    }
}

export function createQueue(dir) {
    mkdirSync(dir, { recursive: true });
    const jobs = new Map();
    const file = (job, ext = ".json") => join(dir, job.id + ext);
    const contentFile = (job) => file(job, job.version ? "." + job.version + ".payload" : ".payload");
    function readContent(job) {
        return JSON.parse(readFileSync(contentFile(job), "utf8"));
    }
    function save(job) {
        writeFileSync(file(job, ".tmp"), JSON.stringify(job), { mode: 0o600 });
        renameSync(file(job, ".tmp"), file(job));
        jobs.set(job.id, job);
    }
    function finish(job, status, results = [], now = Date.now()) {
        if (job.rule && status !== "cancelled") {
            const following = nextAt(job.rule, Math.max(job.at, now));
            if (following !== null) {
                save({ ...job, status: "waiting", at: following, last: { at: job.at, status }, results });
                return;
            }
        }
        save({ ...job, status, results });
        if (status === "cancelled") rmSync(contentFile(job), { force: true });
    }
    for (const f of readdirSync(dir)) {
        if (!/^[a-f0-9-]{36}\.json$/.test(f)) continue;
        const job = JSON.parse(readFileSync(join(dir, f), "utf8"));
        if (f !== job.id + ".json") throw Error("Invalid job");
        if (job.status === "sending") finish(job, "uncertain");
        else if (job.status === "waiting" && job.at <= Date.now()) finish(job, "missed");
        else jobs.set(job.id, job);
    }
    function storeDraft(owner, draft, groups, rule, status, previous, results) {
        const { ids, text, images, at } = draft;
        const job = {
            id: previous?.id ?? randomUUID(),
            owner,
            at,
            rule,
            status,
            version: randomUUID(),
            results,
            excerpt: text.slice(0, 150),
            photos: images.length,
            targets: ids.map((id) => ({ id, name: groups.find((g) => g.id === id).name })),
        };
        // Publish the new metadata only after the replacement content is on disk.
        writeFileSync(contentFile(job), JSON.stringify({ ids, text, images }), { mode: 0o600, flag: "wx" });
        try {
            save(job);
        } catch (error) {
            rmSync(contentFile(job), { force: true });
            throw error;
        }
        if (previous) rmSync(contentFile(previous), { force: true });
        return { id: job.id };
    }
    return {
        draft(owner, id) {
            const job = jobs.get(id);
            if (!job || job.owner !== owner || job.status === "sending") throw Error("Unavailable");
            try {
                return { ...readContent(job), job };
            } catch (error) {
                if (error.code !== "ENOENT" || job.status === "waiting") throw error;
                return { job, text: job.excerpt, images: [], ids: job.targets.map((g) => g.id), partial: true };
            }
        },
        archive(owner, draft, groups, results) {
            const status =
                owner === "demo"
                    ? "demo"
                    : results.length === draft.ids.length && results.every((r) => r.ok)
                      ? "done"
                      : "uncertain";
            return storeDraft(owner, { ...draft, at: Date.now() }, groups, null, status, null, results);
        },
        list(owner) {
            return [...jobs.values()].filter((j) => j.owner === owner).sort((a, b) => a.at - b.at);
        },
        add(owner, draft, groups) {
            if (!Number.isSafeInteger(draft.at) || draft.at <= Date.now() || draft.at > 8640000000000000)
                throw Error("Invalid time");
            validate(draft, groups);
            const { at, update } = draft;
            const previous = update ? jobs.get(update.id) : null;
            if (
                update &&
                (!previous ||
                    previous.owner !== owner ||
                    previous.status !== "waiting" ||
                    previous.at !== update.at ||
                    previous.version !== update.version)
            )
                throw Error("Schedule changed");
            const rule = draft.rule == null ? null : normalizeRule(draft.rule);
            if (rule && nextAt(rule, Date.now()) !== at) throw Error("Invalid first occurrence");
            return storeDraft(owner, draft, groups, rule, "waiting", previous);
        },
        deleteSent(owner, id) {
            const job = jobs.get(id);
            if (!job || job.owner !== owner || !["done", "demo", "cancelled"].includes(job.status))
                throw Error("Cannot delete");
            rmSync(contentFile(job), { force: true });
            rmSync(file(job), { force: true });
            jobs.delete(id);
        },
        cancel(owner, id) {
            const job = jobs.get(id);
            if (!job || job.owner !== owner || job.status !== "waiting") throw Error("Cannot cancel");
            finish(job, "cancelled");
        },
        async tick(owner, s, now = Date.now()) {
            for (const job of jobs.values()) {
                if (job.status !== "waiting" || job.at > now) continue;
                if (now - job.at >= 60000) {
                    finish(job, "missed", [], now);
                    continue;
                }
                if (job.owner === "demo") {
                    finish(job, "demo", [], now);
                    continue;
                }
                if (job.owner !== owner || !s.live) {
                    finish(job, "offline", [], now);
                    continue;
                }
                if (s.busy) continue;
                if (job.targets.some((t) => !s.groups.some((g) => g.id === t.id && g.name === t.name))) {
                    finish(job, "changed", [], now);
                    continue;
                }
                save({ ...job, status: "sending" });
                let results;
                try {
                    const draft = readContent(job);
                    results = (await send(s, draft)).results;
                } catch {
                    finish(job, "uncertain", [], now);
                    return;
                }
                finish(
                    job,
                    results.length === job.targets.length && results.every((r) => r.ok) ? "done" : "uncertain",
                    results,
                    now,
                );
                return;
            }
        },
    };
}
