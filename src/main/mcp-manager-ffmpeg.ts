// tools_ffmpeg in Studio (МП0а, note 26 §7.4 «Studio — не песочница», §7.9 п.6): an ALLOWLIST of FFmpeg
// options and input formats, files only inside the project's folders, no protocols but plain files
// (http/https inputs are returned for the caller's address check), no capture devices, no filters that
// load plugins or code, talk to the network or change other filters while running, and the file
// arguments of filters (movie, subtitles, lut3d, drawtext fontfile…) checked like inputs and outputs.
// Inputs that are playlists, manifests or scripts (HLS, DASH, PLS, SDP, AviSynth, VapourSynth…) are
// refused by name and, when the file can be read, by content: FFmpeg would open whatever they name.
// Pure: the Brain calls it from decideTool; the engine can call the same function for every client
// (handoff), so the rule does not rest on the model obeying. What a file says can change after this
// check, so the engine must also run every local input with `-protocol_whitelist file,pipe` (handoff).
import path from "node:path";

export interface FfmpegPaths {
  /** Absolute path inside the folders this call may read (inputs, filter files). */
  canRead(p: string): boolean;
  /** Absolute path inside the folders this call may write (outputs, written filter files, cwd). */
  canWrite(p: string): boolean;
  /** The first bytes of a readable file as text, or null (lets the check see playlists and manifests). */
  peek?(p: string): string | null;
  /** Where relative paths resolve when the call names no folder (the engine's renders folder), if known. */
  base?: string;
  /** Why a path canRead/canWrite refused is refused, in the caller's words (default: outside the project's folders). */
  refusal?(p: string, mode: "read" | "write"): string | null;
}

export type FfmpegCheck = { ok: true; urls: string[] } | { ok: false; reason: string };

type Kind = "flag" | "value" | "graph" | "params" | "format" | "safe" | "write" | "outformat" | "pattern";

/** Options Studio runs (name without the leading dash; a «:stream» suffix is allowed on all of them). */
const OPTIONS: Record<string, Kind> = {};
const add = (kind: Kind, names: string) => {
  for (const n of names.split(/\s+/).filter(Boolean)) OPTIONS[n] = kind;
};
add("flag", "y n an vn sn dn shortest hide_banner nostdin nostats stats re copyts start_at_zero accurate_seek noaccurate_seek ignore_unknown benchmark benchmark_all xerror autorotate noautorotate autoscale noautoscale debug_ts copyinkf seek_timestamp bitexact copy_unknown");
add("value", "sws_flags vtag atag stag stats_period max_error_rate frame_size apply_cropping hwaccel_flags copytb");
add(
  "value",
  [
    "c codec acodec vcodec scodec dcodec b ab vb maxrate minrate bufsize crf qp cq q qscale qmin qmax global_quality preset tune profile level",
    "pix_fmt pixel_format s video_size r framerate fpsmax fps_mode vsync aspect ar ac sample_fmt channel_layout ch_layout",
    "ss sseof t to itsoffset itsscale stream_loop loop ignore_loop frames vframes aframes dframes",
    "map map_metadata map_chapters metadata disposition tag strict threads filter_threads filter_complex_threads",
    "g keyint_min sc_threshold bf refs coder flags flags2 movflags brand write_tmcd timecode force_key_frames forced-idr",
    "color_range colorspace color_primaries color_trc chroma_sample_location field_order top bsf absf vbsf async",
    "loglevel v analyzeduration probesize thread_queue_size guess_layout_max fflags avoid_negative_ts max_muxing_queue_size max_interleave_delta muxdelay muxpreload err_detect abort_on",
    "hwaccel hwaccel_device hwaccel_output_format init_hw_device filter_hw_device",
    "rc rc-lookahead spatial_aq temporal_aq aq-mode aq-strength b_ref_mode multipass tier look_ahead low_power async_depth",
    "row-mt tile-columns tile-rows frame-parallel deadline quality cpu-used speed auto-alt-ref lag-in-frames arnr-maxframes arnr-strength static-thresh lossless compression_level alpha_quality vendor aq",
    "update start_number frame_pts display_rotation display_hflip display_vflip enc_time_base time_base fs timelimit discard skip_frame lowres pass readrate readrate_initial_burst shortest_buf_duration",
    "segment_time segment_times reset_timestamps segment_list_type hls_time hls_list_size hls_playlist_type hls_flags hls_segment_type",
    "trellis cutoff vbr application frame_duration mbd subq partitions weightp me_method bluray-compat nal-hrd",
    "id3v2_version write_id3v1 write_xing cues_to_front reserve_index_space frag_duration min_frag_duration frag_size use_editlist ignore_editlist ignore_chapters default_mode max_delay auto_convert pkt_size",
  ].join(" "),
);
add("graph", "vf af filter filter_complex lavfi");
add("params", "x264-params x265-params x264opts svtav1-params aom-params rav1e-params kvazaar-params");
add("format", "f");
add("safe", "safe");
add("pattern", "pattern_type");
// Options that name a file of their own (relative to the output's folder): checked like an output.
add("write", "hls_segment_filename segment_list master_pl_name");
// Options that name the format of the files a muxer writes (segment): checked like -f of an output.
add("outformat", "segment_format");

/** Options that read or write files by a path of their own, or change what may be reached: refused. */
const REFUSED: Record<string, string> = {
  report: "writes a log file outside the project",
  vstats: "writes a statistics file",
  vstats_file: "writes a statistics file anywhere",
  passlogfile: "writes the two-pass log anywhere",
  dump_attachment: "writes attachments anywhere",
  attach: "reads any file as an attachment",
  filter_script: "reads the filtergraph from a file Gargona cannot check (write it inline)",
  filter_complex_script: "reads the filtergraph from a file Gargona cannot check (write it inline)",
  fpre: "reads a preset file",
  vpre: "reads a preset file",
  apre: "reads a preset file",
  spre: "reads a preset file",
  sdp_file: "writes an SDP file",
  progress: "sends progress to a file or an address",
  protocol_whitelist: "changes what FFmpeg may reach",
  protocol_blacklist: "changes what FFmpeg may reach",
  hls_key_info_file: "reads a key file",
  stdin: "reads the console",
  dump: "prints raw packets",
  hex: "prints raw packets",
};

/**
 * Input formats (demuxers) Studio opens: media containers, raw streams, images, subtitles, a filter
 * graph (lavfi, checked) and concat lists (safe mode only). Playlists and manifests (hls, dash), scripts
 * (avisynth, vapoursynth), network and device inputs are not on it.
 */
const INPUT_FORMATS = new Set(
  (
    "mov mp4 m4a 3gp 3g2 mj2 matroska webm avi mpegts mpeg mpegvideo flv ogg wav w64 aiff caf mp3 aac adts flac ac3 eac3 dts truehd mlp " +
    "h264 hevc h265 vvc av1 obu ivf m4v mjpeg image2 png_pipe jpeg_pipe webp_pipe gif apng rawvideo yuv4mpegpipe " +
    "s8 u8 s16le s16be s24le s24be s32le s32be u16le u16be u24le u24be u32le u32be f32le f32be f64le f64be alaw mulaw " +
    "srt subrip ass ssa webvtt lrc microdvd sami mxf gxf nut dv asf wtv rm amr opus wv ape tta dsf concat lavfi"
  ).split(/\s+/),
);
/** Input formats that capture the screen, a camera, a microphone or a device; output devices (windows, sound cards). */
const DEVICE_FORMAT = /^(gdigrab|dshow|vfwcap|x11grab|xcbgrab|avfoundation|kmsgrab|fbdev|v4l2|video4linux2|alsa|pulse|oss|openal|jack|sndio|libcdio|decklink|android_camera|lavfi_device|sdl|sdl2|opengl|xv|caca|audiotoolbox)$/i;
/** Output formats that send to the network or fan out to arbitrary targets. */
const NETWORK_FORMAT = /^(tee|rtp|rtp_mpegts|rtsp|sap|fifo|fifo_test|whip|rtmp|flv_rtmp|udp|srt|rist)$/i;
/** Filters that load plugins or code, open sockets, capture the desktop, or change other filters while running. */
const REFUSED_FILTER: [RegExp, string][] = [
  [/^(zmq|azmq)$/i, "opens a network socket"],
  [/^(ladspa|lv2|frei0r|frei0r_src)$/i, "loads a plugin"],
  [/^(program_opencl|openclsrc)$/i, "loads code from a file"],
  [/^(ddagrab|gdigrab)$/i, "captures the screen"],
  [/^a?sendcmd$/i, "changes other filters' settings while running (file arguments Gargona cannot check)"],
];
/** File arguments of filters: [filter, key or positional index, mode]. */
const FILTER_FILES: [RegExp, (string | number)[], "read" | "write"][] = [
  [/^a?movie$/i, [0, "filename"], "read"],
  [/^(subtitles|ass)$/i, [0, "filename", "f"], "read"],
  [/^lut(1d|3d)$/i, [0, "file"], "read"],
  [/^drawtext$/i, ["fontfile", "textfile"], "read"],
  [/^arnndn$/i, ["model", "m"], "read"],
  [/^vidstabtransform$/i, ["input", "i"], "read"],
  [/^libplacebo$/i, ["custom_shader_path"], "read"],
  [/^(dnn_processing|dnn_classify|dnn_detect|sr|derain|dnn_.*)$/i, ["model"], "read"],
  [/^ocr$/i, ["datapath"], "read"],
  [/^cover_rect$/i, ["cover"], "read"],
  [/^find_rect$/i, ["object"], "read"],
  [/^sofalizer$/i, ["sofa"], "read"],
  [/^whisper$/i, ["model", "vad_model"], "read"],
  [/^vidstabdetect$/i, ["result"], "write"],
  [/^(psnr|ssim)$/i, ["stats_file", "f"], "write"],
  [/^(libvmaf|vmaf)$/i, ["log_path"], "write"],
  [/^signature$/i, ["filename"], "write"],
  [/^a?metadata$/i, ["file"], "write"],
  [/^deshake$/i, ["filename"], "write"],
  [/^firequalizer$/i, ["dumpfile"], "write"],
];
/** Generic file keys for any filter not listed above. */
const FILE_KEY_READ = /^(file|filename|fontfile|textfile|model|vad_model|datapath|custom_shader_path|fontsdir|db_path|sofa|source|shader)$/i;
const FILE_KEY_WRITE = /^(stats_file|log_path|log_file|logfile|result|dumpfile|destination|out_file|outfile|output)$/i;
/** Encoder parameter keys that read or write files (x264/x265/SVT-AV1/aom…). */
const PARAM_FILE_KEY = /^(stats|csv|analysis-save|analysis-load|analysis-reuse-file|qpfile|dump-yuv|recon|zonefile|lambda-file|scaling-list|fgs-table|film-grain-table|passlogfile|output|input)$/i;
/** Playlists, manifests and scripts by name: FFmpeg would open whatever files or addresses they name, or run them. */
const MANIFEST_EXT = /\.(m3u8?|mpd|pls|xspf|asx|wpl|smil|ism|isml|f4m|sdp|avs|avsi|vpy)$/i;
/** Windows device names: writing to them reaches a port or the console, not a file. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\.[^\\/]*)?$/i;

/**
 * The protocol FFmpeg would use for an argument, the way FFmpeg reads it: the leading characters it
 * allows in a scheme followed by «:» (two characters or more: «C:» is a drive), or «name,» (FFmpeg
 * special-cases «subfile,»; any such prefix is treated as a protocol here). Null for a plain path.
 */
export function protocolOf(s: string): string | null {
  const m = /^([A-Za-z0-9+.-]+)([,:])/.exec(String(s).trim());
  if (!m || m[1].length < 2) return null;
  return m[2] === "," ? `${m[1].toLowerCase()},` : m[1].toLowerCase();
}

/** What kind of playlist or manifest the first bytes of a file are, or null (ffconcat lists are safe-mode lists, not flagged). */
export function manifestKind(head: string | null | undefined): string | null {
  if (!head) return null;
  const t = head.replace(/^﻿/, "").slice(0, 4096);
  if (/^\s*#EXTM3U/.test(t) || /^\s*#EXT(INF|-X-)/m.test(t)) return "an HLS or M3U playlist";
  if (/^\s*\[playlist\]/i.test(t)) return "a PLS playlist";
  if (/<MPD[\s>]/.test(t)) return "a DASH manifest";
  if (/<(smil|asx|playlist|CompositionPlaylist|SmoothStreamingMedia|manifest)[\s>]/i.test(t)) return "a playlist or manifest";
  if (/^\s*v=0\r?\n/.test(t) && /^[osmc]=/m.test(t)) return "an SDP description (it opens network streams)";
  return null;
}

function climbs(p: string): boolean {
  return p.split(/[\\/]+/).includes("..");
}

/** Absolute form of a path argument (relative ones against `base`), or null when the base is unknown. */
function resolveArg(v: string, base?: string): string | null {
  if (path.isAbsolute(v)) return v;
  return base ? path.resolve(base, v) : null;
}

/** A file argument: inside the readable/writable folders, or relative to the call's folder without «..». */
function fileOk(p: string, mode: "read" | "write", can: FfmpegPaths, what: string, base?: string): string | null {
  const v = p.trim();
  if (!v) return `${what} is empty`;
  if (v === "-") return `${what} is the console (stdin/stdout), which Studio does not use`;
  const scheme = protocolOf(v);
  if (scheme === "file" && /^file:/i.test(v)) return fileOk(v.replace(/^file:(\/\/)?/i, ""), mode, can, what, base);
  if (scheme) return `${what} uses the ${scheme.replace(/,$/, "")} protocol; Studio runs FFmpeg on files only (import from an address with media_import_url first)`;
  if (/^[a-z]:(?![\\/])/i.test(v)) return `${what} (${v}) is relative to a drive; use a full path`;
  if (/^[\\/]{2}[.?][\\/]/.test(v)) return `${what} (${v}) is a device path, not a file`;
  if (DEVICE_NAME.test(path.basename(v))) return `${what} (${v}) is a Windows device name, not a file`;
  if (climbs(v) && !path.isAbsolute(v)) return `${what} (${v}) climbs out of the project's folder with «..»`;
  const abs = resolveArg(v, base);
  if (abs) {
    if (mode === "write" ? can.canWrite(abs) : can.canRead(abs) || can.canWrite(abs)) return null;
    return `${what} (${v}) ${can.refusal?.(abs, mode) || "is outside this project's folders"}`;
  }
  return null; // relative to the engine's renders folder (inside the project), no «..»
}

/** A file FFmpeg will open and demux: not a playlist, manifest or script by name or (when readable) by content. */
function demuxOk(p: string, can: FfmpegPaths, what: string, base?: string): string | null {
  const v = p.trim().replace(/^file:(\/\/)?/i, "");
  if (MANIFEST_EXT.test(v)) return `${what} (${path.basename(v)}) is a playlist, manifest or script: FFmpeg would open whatever files or addresses it names, or run it, so Studio does not read it`;
  const abs = resolveArg(v, base);
  const kind = abs && can.peek ? manifestKind(can.peek(abs)) : null;
  if (kind) return `${what} (${path.basename(v)}) is ${kind}: FFmpeg would open whatever files or addresses it names, so Studio does not read it`;
  return null;
}

/** Split on separators outside quotes and [labels], honouring backslash escapes. */
function splitTop(s: string, seps: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      cur += ch + s[++i];
      continue;
    }
    if (ch === "'") q = !q;
    else if (!q && ch === "[") depth++;
    else if (!q && ch === "]") depth = Math.max(0, depth - 1);
    if (!q && depth === 0 && seps.includes(ch)) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** A filter option value as FFmpeg reads it: quotes removed, «\:» → «:». */
function unescape(v: string): string {
  let out = "";
  let q = false;
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (ch === "'") {
      q = !q;
      continue;
    }
    if (ch === "\\" && i + 1 < v.length && !q) {
      out += v[++i];
      continue;
    }
    out += ch;
  }
  return out.trim();
}

function checkGraph(graph: string, can: FfmpegPaths, urls: string[], base?: string): string | null {
  for (const chain of splitTop(graph, ";")) {
    for (let f of splitTop(chain, ",")) {
      f = f.trim().replace(/^(\s*\[[^\]]*\]\s*)+/, "").replace(/(\s*\[[^\]]*\]\s*)+$/, "").trim();
      if (!f) continue;
      const eq = f.indexOf("=");
      const name = (eq < 0 ? f : f.slice(0, eq)).trim().replace(/@.*$/, "");
      const refused = REFUSED_FILTER.find(([re]) => re.test(name));
      if (refused) return `the ${name} filter ${refused[1]}`;
      if (eq < 0) continue;
      const parts = splitTop(f.slice(eq + 1), ":");
      const files = FILTER_FILES.find(([re]) => re.test(name));
      const isMovie = /^a?movie$/i.test(name);
      const demuxes = isMovie || /^(subtitles|ass)$/i.test(name);
      for (let idx = 0; idx < parts.length; idx++) {
        const raw = parts[idx];
        const m = /^([A-Za-z_][\w-]*)=(.*)$/s.exec(raw);
        const key = m ? m[1] : idx;
        const value = unescape(m ? m[2] : raw);
        if (!value) continue;
        if (isMovie && (key === "format_opts" || key === "fo")) return `the ${name} filter's format_opts change what FFmpeg may reach`;
        if (isMovie && (key === "f" || key === "format_name") && !INPUT_FORMATS.has(value.toLowerCase())) return `the ${name} filter's format ${value} is not on Studio's list of input formats`;
        // libvmaf: model=path=<file>|… names model files inside one value.
        if (/^(libvmaf|vmaf)$/i.test(name) && key === "model") {
          for (const piece of value.split("|")) {
            const pm = /^path=(.*)$/s.exec(piece.trim());
            if (pm) {
              const bad = fileOk(pm[1], "read", can, `the ${name} filter's model file`, base);
              if (bad) return bad;
            }
          }
          continue;
        }
        const listed = !!files && files[1].includes(key);
        const genericRead = typeof key === "string" && FILE_KEY_READ.test(key);
        const genericWrite = typeof key === "string" && FILE_KEY_WRITE.test(key);
        const scheme = protocolOf(value);
        const writes = (listed && files![2] === "write") || (!listed && genericWrite);
        if (scheme && writes && !(scheme === "file" && /^file:/i.test(value))) return `the ${name} filter would send its output to a ${scheme.replace(/,$/, "")} address, which Studio does not allow`;
        if (scheme === "http" || scheme === "https") {
          urls.push(value);
          continue;
        }
        if (scheme && scheme !== "file" && /:\/\//.test(value)) return `the ${name} filter reaches ${scheme}://, which Studio does not open`;
        const looksAbsolute = path.isAbsolute(value) || /^[a-z]:[\\/]/i.test(value);
        if (!listed && !genericRead && !genericWrite && !looksAbsolute) continue;
        const mode = listed ? files![2] : genericWrite ? "write" : "read";
        const bad = fileOk(value, mode, can, `the ${name} filter's file`, base);
        if (bad) return bad;
        if (demuxes && mode === "read" && (listed || genericRead)) {
          const bad2 = demuxOk(value, can, `the ${name} filter's file`, base);
          if (bad2) return bad2;
        }
      }
    }
  }
  return null;
}

function checkParams(opt: string, value: string, can: FfmpegPaths, base?: string): string | null {
  for (const kv of value.split(":")) {
    const [k, ...rest] = kv.split("=");
    const v = rest.join("=");
    if (PARAM_FILE_KEY.test(k.trim())) return `-${opt} ${k.trim()}= reads or writes a file`;
    if (v && (path.isAbsolute(v) || /^[a-z]:[\\/]/i.test(v) || protocolOf(v))) {
      const bad = fileOk(v, "write", can, `-${opt} ${k.trim()}`, base);
      if (bad) return bad;
    }
  }
  return null;
}

/**
 * Check one tools_ffmpeg call. `args` without the binary; `cwd`: the folder the call asks to run in
 * (undefined: the engine's renders folder inside the project, `can.base` when known).
 */
export function checkFfmpegArgs(args: unknown, cwd: unknown, can: FfmpegPaths): FfmpegCheck {
  if (!Array.isArray(args) || !args.length) return { ok: false, reason: "no arguments" };
  if (args.length > 400) return { ok: false, reason: "too many arguments to check" };
  const a = args.map((x) => String(x));
  let base = can.base;
  if (cwd !== undefined && cwd !== null && cwd !== "") {
    const c = String(cwd);
    if (!path.isAbsolute(c) || !can.canWrite(c)) return { ok: false, reason: `the folder it runs in (${c}) is outside this project's folders` };
    base = c;
  }
  const urls: string[] = [];
  let fmt: string | null = null;
  let safe0 = false;
  let glob = false;
  for (let i = 0; i < a.length; i++) {
    const tok = a[i];
    if (tok.startsWith("-") && tok !== "-" && !/^-\d/.test(tok)) {
      const full = tok.slice(1);
      const base0 = full.split(":")[0];
      if (base0 === "i") {
        const v = a[++i];
        if (v === undefined) return { ok: false, reason: "-i has no input" };
        const inFmt = fmt;
        fmt = null;
        const unsafe = safe0;
        safe0 = false;
        const isGlob = glob;
        glob = false;
        if (unsafe) return { ok: false, reason: "-safe 0 lets a concat list name any file" };
        if (inFmt && DEVICE_FORMAT.test(inFmt)) return { ok: false, reason: `-f ${inFmt} captures the screen, a camera, a microphone or a device` };
        if (inFmt && !INPUT_FORMATS.has(inFmt.toLowerCase())) return { ok: false, reason: `-f ${inFmt} is not on Studio's list of input formats (playlists, manifests, scripts and network or device inputs are not)` };
        if (inFmt && /^lavfi$/i.test(inFmt)) {
          const bad = checkGraph(v, can, urls, base);
          if (bad) return { ok: false, reason: bad };
          continue;
        }
        const scheme = protocolOf(v);
        if (scheme === "http" || scheme === "https") {
          if (MANIFEST_EXT.test(v.replace(/[?#].*$/, ""))) return { ok: false, reason: `the input ${v} is a playlist or manifest: FFmpeg would open whatever addresses it names (import the media itself with media_import_url)` };
          urls.push(v);
          continue;
        }
        if (isGlob && /[{}~]/.test(v)) return { ok: false, reason: `the glob ${v} uses braces or «~», which may reach outside the project's folders` };
        const bad = fileOk(v, "read", can, `the input ${v}`, base);
        if (bad) return { ok: false, reason: bad };
        // An explicit media format reads the file as that format; without one FFmpeg probes the content.
        const bad2 = !inFmt || /^concat$/i.test(inFmt) ? demuxOk(v, can, `the input ${v}`, base) : MANIFEST_EXT.test(v) ? demuxOk(v, can, `the input ${v}`, base) : null;
        if (bad2) return { ok: false, reason: bad2 };
        continue;
      }
      if (REFUSED[base0]) return { ok: false, reason: `-${base0} ${REFUSED[base0]}` };
      const kind = OPTIONS[base0];
      if (!kind) return { ok: false, reason: `-${base0} is not on Studio's list of FFmpeg options` };
      if (kind === "flag") continue;
      const v = a[++i];
      if (v === undefined) return { ok: false, reason: `-${base0} has no value` };
      if (kind === "format") {
        if (NETWORK_FORMAT.test(v.trim())) return { ok: false, reason: `-f ${v} sends to the network or to several targets` };
        fmt = v.trim();
      } else if (kind === "outformat") {
        if (NETWORK_FORMAT.test(v.trim()) || DEVICE_FORMAT.test(v.trim())) return { ok: false, reason: `-${base0} ${v} sends to the network, a device or several targets` };
      } else if (kind === "safe") {
        safe0 = v.trim() === "0";
      } else if (kind === "pattern") {
        glob = /glob/i.test(v);
      } else if (kind === "graph") {
        const bad = checkGraph(v, can, urls, base);
        if (bad) return { ok: false, reason: bad };
      } else if (kind === "params") {
        const bad = checkParams(base0, v, can, base);
        if (bad) return { ok: false, reason: bad };
      } else if (kind === "write") {
        const bad = fileOk(v, "write", can, `-${base0}`, base);
        if (bad) return { ok: false, reason: bad };
      }
      continue;
    }
    // A positional argument: an output file.
    const outFmt = fmt;
    fmt = null;
    if (safe0) return { ok: false, reason: "-safe 0 lets a concat list name any file" };
    if (outFmt && DEVICE_FORMAT.test(outFmt)) return { ok: false, reason: `-f ${outFmt} writes to a device or opens a window` };
    if (outFmt && /^null$/i.test(outFmt) && (tok === "-" || /^(nul|\/dev\/null)$/i.test(tok))) continue;
    const bad = fileOk(tok, "write", can, `the output ${tok}`, base);
    if (bad) return { ok: false, reason: bad };
  }
  return { ok: true, urls };
}

/** What each FFmpeg input may reach at run time: plain files (and FFmpeg's own pipe), or the web for an http(s) address. */
export const FILE_PROTOCOLS = "file,pipe";
export const WEB_PROTOCOLS = "http,https,tcp,tls";

/**
 * The arguments of a call that passed checkFfmpegArgs, with `-protocol_whitelist` before every input
 * (the engine runs this for every client, integration of sprint 2, note 26 §7.4): a local input may open
 * files only, an http(s) input only the web. What a file says can change after the check (a playlist
 * written in between, a concat list that names an address); the whitelist holds at run time, and the
 * concat demuxer passes it on to the files it opens. The movie filter does not inherit it, which is why
 * its file arguments are checked by name and content (checkGraph).
 */
export function protectInputs(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const tok = String(args[i]);
    if (!(tok.startsWith("-") && tok !== "-" && !/^-\d/.test(tok))) {
      out.push(tok);
      continue;
    }
    const base0 = tok.slice(1).split(":")[0];
    if (base0 === "i") {
      const v = args[i + 1] === undefined ? undefined : String(args[++i]);
      const scheme = v === undefined ? null : protocolOf(v);
      out.push("-protocol_whitelist", scheme === "http" || scheme === "https" ? WEB_PROTOCOLS : FILE_PROTOCOLS, tok);
      if (v !== undefined) out.push(v);
      continue;
    }
    out.push(tok);
    if (OPTIONS[base0] !== "flag" && args[i + 1] !== undefined) out.push(String(args[++i]));
  }
  return out;
}

/**
 * One file FFprobe reads (tools_ffprobe): "url" for an http(s) address (the caller checks it), "file"
 * with its absolute path, or a refusal (another protocol, a relative path, a playlist or manifest).
 */
export function probeTarget(p: unknown, can: Pick<FfmpegPaths, "peek">): { kind: "url"; url: string } | { kind: "file"; path: string } | { kind: "refused"; reason: string } {
  const v = typeof p === "string" ? p.trim() : "";
  if (!v) return { kind: "refused", reason: "FFprobe needs a file" };
  const scheme = protocolOf(v);
  if (scheme === "http" || scheme === "https") return MANIFEST_EXT.test(v.replace(/[?#].*$/, "")) ? { kind: "refused", reason: `${v} is a playlist or manifest: FFprobe would open whatever addresses it names` } : { kind: "url", url: v };
  const local = scheme === "file" && /^file:/i.test(v) ? v.replace(/^file:(\/\/)?/i, "") : v;
  if (protocolOf(local)) return { kind: "refused", reason: `${v} uses the ${protocolOf(local)!.replace(/,$/, "")} protocol; Studio probes files only` };
  if (!path.isAbsolute(local)) return { kind: "refused", reason: `${v} is not a full path` };
  const bad = demuxOk(local, { canRead: () => true, canWrite: () => true, peek: can.peek }, "the file");
  if (bad) return { kind: "refused", reason: bad };
  return { kind: "file", path: local };
}
