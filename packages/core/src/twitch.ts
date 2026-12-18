/** Keep channel pages separate from finite videos. Only channels start a timed recording. */
export type TwitchSource =
  | { kind: "live"; channel: string; url: string }
  | { kind: "vod" | "clip"; url: string }
  | { kind: "invalid" };

export function twitchSource(input: string): TwitchSource | undefined {
  const raw = input.trim();
  if (!/^(?:https?:\/\/)?(?:(?:www|m|go|clips|player)\.)?twitch\.tv(?:[/?#]|$)/i.test(raw)) return;
  const u = new URL(/^https?:/i.test(raw) ? raw : "https://" + raw);
  const path = u.pathname.replace(/\/+$/, "");
  const player = u.hostname === "player.twitch.tv";
  const clips = u.hostname === "clips.twitch.tv";
  const invalid = { kind: "invalid" } as const;
  const slug = clips
    ? path === "/embed" ? u.searchParams.get("clip") : path.split("/").pop()
    : path.match(/^\/(?:\w+\/)?clip\/([\w-]+)$/i)?.[1];
  if (slug && /^[\w-]+$/.test(slug)) return { kind: "clip", url: "https://clips.twitch.tv/" + slug };
  if (clips) return invalid;
  const vod = player ? u.searchParams.get("video")?.replace(/^v/, "")
    : path.match(/^\/(?:videos|\w+\/v(?:ideo)?)\/(\d+)$/i)?.[1];
  if (vod && /^\d+$/.test(vod)) return { kind: "vod", url: "https://www.twitch.tv/videos/" + vod + u.search };
  const channel = player ? u.searchParams.get("channel") : path.match(/^\/(\w+)$/)?.[1];
  if (!channel || !/^\w{1,25}$/.test(channel) || /^(directory|downloads|following|settings|subscriptions|videos|clip|clips|search|login|signup)$/i.test(channel)) return invalid;
  return { kind: "live", channel, url: "https://www.twitch.tv/" + channel };
}
