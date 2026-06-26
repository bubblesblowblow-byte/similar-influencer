#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const PROFILE_PATH = "/api/v1/instagram/v3/get_user_profile";
const REELS_PATH = "/api/v1/instagram/v2/fetch_user_reels";

function parseArgs(argv) {
  const args = {
    input: "",
    accounts: "",
    outDir: "",
    tokenEnv: "TIKHUB_TOKEN",
    nodeModules: "",
    targetCount: 10,
    maxPages: 4,
    sleepMs: 500,
    noXlsx: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--input") {
      args.input = next;
      i += 1;
    } else if (arg === "--accounts") {
      args.accounts = next;
      i += 1;
    } else if (arg === "--out-dir") {
      args.outDir = next;
      i += 1;
    } else if (arg === "--token-env") {
      args.tokenEnv = next;
      i += 1;
    } else if (arg === "--node-modules") {
      args.nodeModules = next;
      i += 1;
    } else if (arg === "--target-count") {
      args.targetCount = Number(next);
      i += 1;
    } else if (arg === "--max-pages") {
      args.maxPages = Number(next);
      i += 1;
    } else if (arg === "--sleep-ms") {
      args.sleepMs = Number(next);
      i += 1;
    } else if (arg === "--no-xlsx") {
      args.noXlsx = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage:
  node fetch_instagram_metrics.mjs --input accounts.txt --out-dir outputs/ig_metrics
  node fetch_instagram_metrics.mjs --accounts "user1,user2" --out-dir outputs/ig_metrics

Required:
  Set TIKHUB_TOKEN, or pass --token-env NAME and set that environment variable.

Options:
  --target-count N     Non-pinned reels used in average. Default: 10
  --max-pages N        Reels pages to scan when pinned posts are skipped. Default: 4
  --sleep-ms N         Delay between accounts. Default: 500
  --node-modules PATH  Optional node_modules path for @oai/artifact-tool xlsx export
  --no-xlsx            Write JSON and CSV only`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timestampForPath(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function arrayLength(value) {
  return Array.isArray(value) ? value.length : 0;
}

function isPinned(item) {
  return Boolean(
    item?.is_pinned ||
      arrayLength(item?.timeline_pinned_user_ids) > 0 ||
      arrayLength(item?.clips_tab_pinned_user_ids) > 0,
  );
}

function getPlayCount(item) {
  return numberOrNull(item?.play_count ?? item?.ig_play_count ?? item?.view_count);
}

function getCaption(item) {
  return item?.caption?.text ?? item?.caption_text ?? "";
}

function getShortcode(item) {
  return item?.code ?? item?.shortcode ?? item?.media_code ?? "";
}

function getItems(payload) {
  return payload?.data?.data?.items ?? payload?.data?.items ?? payload?.items ?? [];
}

function getPaginationToken(payload) {
  return payload?.data?.pagination_token ?? payload?.pagination_token ?? null;
}

function normalizeUsername(value) {
  if (!value) return "";
  let text = String(value).trim();
  const markdownUrl = text.match(/\((https?:\/\/[^)]+)\)/i);
  if (markdownUrl) text = markdownUrl[1];
  const urlMatch = text.match(/instagram\.com\/([^/?#\]\)\s]+)/i);
  if (urlMatch) text = urlMatch[1];
  text = text.replace(/^@/, "").replace(/\/$/, "").trim();
  if (!text || text.startsWith("#")) return "";
  if (text.includes(" ")) return "";
  return text;
}

async function readAccounts(args) {
  const values = [];
  if (args.accounts) {
    values.push(...args.accounts.split(/[,;\n\r\t ]+/));
  }
  if (args.input) {
    const text = await fs.readFile(args.input, "utf8");
    values.push(...text.split(/\r?\n/));
  }
  const seen = new Set();
  const accounts = [];
  for (const value of values) {
    const username = normalizeUsername(value);
    if (username && !seen.has(username.toLowerCase())) {
      seen.add(username.toLowerCase());
      accounts.push(username);
    }
  }
  if (!accounts.length) {
    throw new Error("No Instagram usernames found. Provide --input or --accounts.");
  }
  return accounts;
}

async function apiGet(token, route, params, attempt = 1) {
  const url = new URL(`https://api.tikhub.io${route}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });
  const text = await res.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  if (!res.ok || payload?.code >= 400 || payload?.detail?.code >= 400) {
    if (attempt < 3) {
      await sleep(1000 * attempt);
      return apiGet(token, route, params, attempt + 1);
    }
    const message =
      payload?.detail?.message ||
      payload?.message ||
      payload?.raw ||
      `${res.status} ${res.statusText}`;
    throw new Error(message);
  }
  return payload;
}

async function fetchProfile(token, username) {
  const payload = await apiGet(token, PROFILE_PATH, { username });
  const data = payload?.data ?? {};
  return {
    fullName: data.full_name ?? "",
    followers: numberOrNull(data.follower_count ?? data.edge_followed_by?.count),
    isPrivate: Boolean(data.is_private),
    isVerified: Boolean(data.is_verified),
    category: data.category ?? "",
    source:
      payload?.docs ??
      "https://api.tikhub.io/#/Instagram-V3-API/get_user_profile_api_v1_instagram_v3_get_user_profile_get",
  };
}

async function fetchReels(token, username, options) {
  const selected = [];
  const rawRows = [];
  let paginationToken = null;
  let page = 0;
  let pinnedExcluded = 0;

  while (selected.length < options.targetCount && page < options.maxPages) {
    const params = paginationToken
      ? { username, pagination_token: paginationToken }
      : { username };
    const payload = await apiGet(token, REELS_PATH, params);
    const items = getItems(payload);
    paginationToken = getPaginationToken(payload);
    page += 1;

    for (const item of items) {
      const shortcode = getShortcode(item);
      const pinned = isPinned(item);
      const playCount = getPlayCount(item);
      const row = {
        username,
        fetchedOrder: rawRows.length + 1,
        shortcode,
        postUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/` : "",
        pinned,
        selectedForAvg: false,
        playCount,
        likeCount: numberOrNull(item?.like_count),
        commentCount: numberOrNull(item?.comment_count),
        shareCount: numberOrNull(item?.share_count),
        caption: getCaption(item).slice(0, 280),
      };
      if (pinned) {
        pinnedExcluded += 1;
      } else if (playCount !== null && selected.length < options.targetCount) {
        row.selectedForAvg = true;
        selected.push(row);
      }
      rawRows.push(row);
    }
    if (!paginationToken || items.length === 0) break;
    await sleep(250);
  }

  return {
    selected,
    rawRows,
    pinnedExcluded,
    source:
      "https://api.tikhub.io/#/Instagram-V2-API/fetch_user_reels_api_v1_instagram_v2_fetch_user_reels_get",
  };
}

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

async function writeCsv(filePath, rows, headers) {
  const lines = [
    headers.map((h) => csvEscape(h.label)).join(","),
    ...rows.map((row) => headers.map((h) => csvEscape(row[h.key])).join(",")),
  ];
  await fs.writeFile(filePath, `\uFEFF${lines.join("\r\n")}`, "utf8");
}

function artifactToolCandidates(args) {
  return [
    args.nodeModules,
    process.env.ARTIFACT_NODE_MODULES,
    process.env.CODEX_NODE_MODULES,
    "C:/Users/11866/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules",
  ].filter(Boolean);
}

async function loadArtifactTool(args) {
  const localRequire = createRequire(import.meta.url);
  try {
    return localRequire("@oai/artifact-tool");
  } catch {}

  for (const nodeModules of artifactToolCandidates(args)) {
    try {
      const req = createRequire(path.join(nodeModules, "noop.js"));
      return req("@oai/artifact-tool");
    } catch {}
  }
  return null;
}

async function writeXlsx(filePath, summaryRows, rawRows, args) {
  const artifact = await loadArtifactTool(args);
  if (!artifact) return false;
  const { SpreadsheetFile, Workbook } = artifact;
  const workbook = Workbook.create();
  const summary = workbook.worksheets.add("Summary");
  const raw = workbook.worksheets.add("Raw_Data");

  const summaryHeaders = [
    "Instagram",
    "Username",
    "Full Name",
    "Followers (K)",
    "Followers Raw",
    "Avg Plays - Last 10 Non-Pinned Reels (10k)",
    "Avg Plays Raw",
    "Reels Used",
    "Pinned Excluded",
    "Verified",
    "Private",
    "Category",
    "Status",
    "Notes",
    "Pulled At",
    "Profile Source",
    "Reels Source",
  ];
  const rawHeaders = [
    "Username",
    "Fetched Order",
    "Post URL",
    "Shortcode",
    "Pinned",
    "Selected For Avg",
    "Play Count",
    "Like Count",
    "Comment Count",
    "Share Count",
    "Caption Excerpt",
  ];

  const summaryMatrix = [
    summaryHeaders,
    ...summaryRows.map((row) => [
      row.instagramUrl,
      row.username,
      row.fullName,
      row.followersK,
      row.followersRaw,
      row.avgPlays10k,
      row.avgPlaysRaw,
      row.reelsUsed,
      row.pinnedExcluded,
      row.isVerified,
      row.isPrivate,
      row.category,
      row.status,
      row.notes,
      row.pulledAt,
      row.profileSource,
      row.reelsSource,
    ]),
  ];
  const rawMatrix = [
    rawHeaders,
    ...rawRows.map((row) => [
      row.username,
      row.fetchedOrder,
      row.postUrl,
      row.shortcode,
      row.pinned,
      row.selectedForAvg,
      row.playCount,
      row.likeCount,
      row.commentCount,
      row.shareCount,
      row.caption,
    ]),
  ];

  summary.getRangeByIndexes(0, 0, summaryMatrix.length, summaryHeaders.length).values =
    summaryMatrix;
  raw.getRangeByIndexes(0, 0, rawMatrix.length, rawHeaders.length).values = rawMatrix;
  summary.showGridLines = false;
  raw.showGridLines = false;
  summary.freezePanes.freezeRows(1);
  raw.freezePanes.freezeRows(1);

  const headerStyle = { fill: "#1F4E79", font: { bold: true, color: "#FFFFFF" } };
  summary.getRangeByIndexes(0, 0, 1, summaryHeaders.length).format = headerStyle;
  raw.getRangeByIndexes(0, 0, 1, rawHeaders.length).format = headerStyle;
  summary.getRangeByIndexes(1, 3, Math.max(summaryRows.length, 1), 1).format.numberFormat =
    "#,##0.0";
  summary.getRangeByIndexes(1, 4, Math.max(summaryRows.length, 1), 1).format.numberFormat =
    "#,##0";
  summary.getRangeByIndexes(1, 5, Math.max(summaryRows.length, 1), 1).format.numberFormat =
    "#,##0.0";
  summary.getRangeByIndexes(1, 6, Math.max(summaryRows.length, 1), 1).format.numberFormat =
    "#,##0";
  raw.getRangeByIndexes(1, 6, Math.max(rawRows.length, 1), 4).format.numberFormat =
    "#,##0";

  summary.getRange("A:A").format.columnWidth = 36;
  summary.getRange("B:B").format.columnWidth = 23;
  summary.getRange("C:C").format.columnWidth = 42;
  summary.getRange("D:G").format.columnWidth = 17;
  summary.getRange("H:O").format.columnWidth = 14;
  summary.getRange("P:Q").format.columnWidth = 24;
  raw.getRange("A:A").format.columnWidth = 23;
  raw.getRange("C:C").format.columnWidth = 40;
  raw.getRange("K:K").format.columnWidth = 60;
  raw.getRange("K:K").format.wrapText = true;

  summary.tables.add(`A1:Q${summaryMatrix.length}`, true, "InfluencerMetricsSummary");
  raw.tables.add(`A1:K${rawMatrix.length}`, true, "InfluencerReelsRawData");

  const output = await SpreadsheetFile.exportXlsx(workbook);
  await output.save(filePath);
  return true;
}

async function main() {
  const args = parseArgs(process.argv);
  const token = process.env[args.tokenEnv];
  if (!token) {
    throw new Error(`Missing ${args.tokenEnv}. Set it before running the script.`);
  }
  const accounts = await readAccounts(args);
  const outDir =
    args.outDir || path.resolve(process.cwd(), `instagram_metrics_${timestampForPath()}`);
  await fs.mkdir(outDir, { recursive: true });

  const pulledAt = new Date().toISOString().slice(0, 16).replace("T", " ");
  const summaryRows = [];
  const rawRows = [];

  for (const [index, username] of accounts.entries()) {
    console.log(`[${index + 1}/${accounts.length}] ${username}`);
    const instagramUrl = `https://www.instagram.com/${username}/`;
    try {
      const profile = await fetchProfile(token, username);
      await sleep(250);
      const reels = await fetchReels(token, username, args);
      const plays = reels.selected.map((row) => row.playCount).filter((v) => v !== null);
      const avgPlays = average(plays);
      summaryRows.push({
        username,
        instagramUrl,
        fullName: profile.fullName,
        followersRaw: profile.followers,
        followersK: profile.followers === null ? null : profile.followers / 1000,
        avgPlaysRaw: avgPlays,
        avgPlays10k: avgPlays === null ? null : avgPlays / 10000,
        reelsUsed: plays.length,
        pinnedExcluded: reels.pinnedExcluded,
        isPrivate: profile.isPrivate,
        isVerified: profile.isVerified,
        category: profile.category,
        status: plays.length ? "OK" : "No playable reels returned",
        notes:
          plays.length < args.targetCount
            ? `Only ${plays.length} non-pinned reels with play_count returned`
            : "",
        profileSource: profile.source,
        reelsSource: reels.source,
        pulledAt,
      });
      rawRows.push(...reels.rawRows);
    } catch (error) {
      summaryRows.push({
        username,
        instagramUrl,
        fullName: "",
        followersRaw: null,
        followersK: null,
        avgPlaysRaw: null,
        avgPlays10k: null,
        reelsUsed: 0,
        pinnedExcluded: 0,
        isPrivate: null,
        isVerified: null,
        category: "",
        status: "Error",
        notes: error.message,
        profileSource:
          "https://api.tikhub.io/#/Instagram-V3-API/get_user_profile_api_v1_instagram_v3_get_user_profile_get",
        reelsSource:
          "https://api.tikhub.io/#/Instagram-V2-API/fetch_user_reels_api_v1_instagram_v2_fetch_user_reels_get",
        pulledAt,
      });
    }
    await sleep(args.sleepMs);
  }

  await fs.writeFile(
    path.join(outDir, "instagram_metrics.json"),
    JSON.stringify({ summaryRows, rawRows }, null, 2),
    "utf8",
  );

  const summaryCsvHeaders = [
    { key: "instagramUrl", label: "Instagram" },
    { key: "username", label: "Username" },
    { key: "fullName", label: "Full Name" },
    { key: "followersK", label: "Followers (K)" },
    { key: "followersRaw", label: "Followers Raw" },
    { key: "avgPlays10k", label: "Avg Plays - Last 10 Non-Pinned Reels (10k)" },
    { key: "avgPlaysRaw", label: "Avg Plays Raw" },
    { key: "reelsUsed", label: "Reels Used" },
    { key: "pinnedExcluded", label: "Pinned Excluded" },
    { key: "isVerified", label: "Verified" },
    { key: "isPrivate", label: "Private" },
    { key: "category", label: "Category" },
    { key: "status", label: "Status" },
    { key: "notes", label: "Notes" },
    { key: "pulledAt", label: "Pulled At" },
    { key: "profileSource", label: "Profile Source" },
    { key: "reelsSource", label: "Reels Source" },
  ];
  const rawCsvHeaders = [
    { key: "username", label: "Username" },
    { key: "fetchedOrder", label: "Fetched Order" },
    { key: "postUrl", label: "Post URL" },
    { key: "shortcode", label: "Shortcode" },
    { key: "pinned", label: "Pinned" },
    { key: "selectedForAvg", label: "Selected For Avg" },
    { key: "playCount", label: "Play Count" },
    { key: "likeCount", label: "Like Count" },
    { key: "commentCount", label: "Comment Count" },
    { key: "shareCount", label: "Share Count" },
    { key: "caption", label: "Caption Excerpt" },
  ];
  await writeCsv(path.join(outDir, "instagram_metrics_summary.csv"), summaryRows, summaryCsvHeaders);
  await writeCsv(path.join(outDir, "instagram_metrics_raw_data.csv"), rawRows, rawCsvHeaders);

  let xlsxWritten = false;
  if (!args.noXlsx) {
    xlsxWritten = await writeXlsx(
      path.join(outDir, "instagram_metrics_followers_avgplays.xlsx"),
      summaryRows,
      rawRows,
      args,
    );
  }

  console.log(`Saved ${summaryRows.length} summary rows and ${rawRows.length} raw rows to ${outDir}`);
  console.log(xlsxWritten ? "XLSX exported." : "XLSX skipped or @oai/artifact-tool unavailable; CSV and JSON exported.");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
