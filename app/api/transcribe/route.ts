import { NextResponse } from "next/server";

// 硅基流动语音识别配置（仅服务端）
const SILICONFLOW_BASE_URL = "https://api.siliconflow.cn/v1/audio/transcriptions";
const SILICONFLOW_MODEL = "FunAudioLLM/SenseVoiceSmall";

// 尝试用 ffmpeg 把音频转成 wav（格式不支持时的兜底）
async function transcodeToWav(
  input: Buffer,
  ext: string
): Promise<{ buffer: Buffer; ext: string } | null> {
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const execFileAsync = promisify(execFile);
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { randomUUID } = await import("node:crypto");
    const { writeFile, readFile, unlink } = await import("node:fs/promises");

    const id = randomUUID();
    const inPath = join(tmpdir(), `${id}.${ext}`);
    const outPath = join(tmpdir(), `${id}.wav`);
    await writeFile(inPath, input);
    await execFileAsync("ffmpeg", ["-y", "-i", inPath, "-ar", "16000", "-ac", "1", outPath], {
      timeout: 30000,
    });
    const buffer = await readFile(outPath);
    await unlink(inPath).catch(() => {});
    await unlink(outPath).catch(() => {});
    return { buffer, ext: "wav" };
  } catch (e) {
    console.error("ffmpeg 转码失败（可能未安装 ffmpeg）:", e);
    return null;
  }
}

export async function POST(request: Request) {
  const apiKey = process.env.SILICONFLOW_API_KEY;
  if (!apiKey) {
    console.error("transcribe: 未配置 SILICONFLOW_API_KEY");
    return NextResponse.json(
      { error: "服务端未配置 SILICONFLOW_API_KEY" },
      { status: 500 }
    );
  }

  let file: File;
  try {
    const formData = await request.formData();
    const f = formData.get("file");
    if (!(f instanceof File)) {
      return NextResponse.json({ error: "缺少音频文件（字段名 file）" }, { status: 400 });
    }
    file = f;
  } catch {
    return NextResponse.json({ error: "请求体不是合法的 multipart/form-data" }, { status: 400 });
  }

  const ext = (file.name.split(".").pop() || "").toLowerCase() || "webm";

  const callSiliconFlow = async (
    audio: Blob,
    name: string
  ) => {
    const body = new FormData();
    body.append("model", SILICONFLOW_MODEL);
    body.append("response_format", "json");
    body.append("file", audio, name);
    const resp = await fetch(SILICONFLOW_BASE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body,
    });
    const raw = await resp.text();
    return { resp, raw };
  };

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const ext = (file.name.split(".").pop() || "").toLowerCase() || "webm";

    let { resp, raw } = await callSiliconFlow(
      new Blob([new Uint8Array(buf)]),
      file.name
    );

    // 若接口报格式不支持（400/415/422），尝试服务端转 wav 后再调一次
    if (!resp.ok && (resp.status === 400 || resp.status === 415 || resp.status === 422)) {
      console.error("transcribe: 格式可能不受支持，尝试 ffmpeg 转 wav。原始响应:", raw.slice(0, 300));
      const transcoded = await transcodeToWav(buf, ext);
      if (transcoded) {
        ({ resp, raw } = await callSiliconFlow(
          new Blob([new Uint8Array(transcoded.buffer)]),
          `converted.${transcoded.ext}`
        ));
      }
    }

    if (!resp.ok) {
      console.error("SiliconFlow transcribe error:", resp.status, raw.slice(0, 500));
      return NextResponse.json(
        { error: `语音识别失败（HTTP ${resp.status}）`, detail: raw.slice(0, 300) },
        { status: 502 }
      );
    }

    let text = "";
    try {
      const data = JSON.parse(raw);
      text = data?.text ?? "";
    } catch {
      text = raw.trim();
    }
    if (!text) {
      return NextResponse.json({ error: "识别结果为空" }, { status: 502 });
    }
    return NextResponse.json({ text: text.trim() });
  } catch (e) {
    console.error("transcribe error:", e);
    return NextResponse.json({ error: "语音识别服务异常" }, { status: 500 });
  }
}
