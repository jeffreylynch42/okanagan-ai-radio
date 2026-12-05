import ffmpegStatic from "ffmpeg-static";

export function ffmpegBin() {
  return process.env.FFMPEG_BIN?.trim() || ffmpegStatic || "ffmpeg";
}
