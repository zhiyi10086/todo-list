import { NextResponse } from "next/server";

// DeepSeek 配置（仅服务端，Key 只从环境变量读取）
const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DEEPSEEK_MODEL = "deepseek-chat";

const SYSTEM_PROMPT = `你是一个任务解析助手。用户会输入一句自然语言，你要把其中的待办任务解析成 JSON 数组，并只返回 JSON，不要输出任何其他内容（不要 markdown 代码块、不要解释、不要前后缀）。

输出格式（严格）：
{"todos":[{"text":"任务内容","due_date":"截止时间(ISO 8601 格式)或 null","priority":"高"或"中"或"低"}]}

规则：
1. 一句话里可能包含多个任务（例如"明天买菜，后天交作业"），要拆成多条；只有一条就返回只有一个元素的数组
2. text 是简洁的任务内容（不要带时间状语）
3. due_date：用户提到具体时间（如"明天下午三点""后天早上八点""周五"）就转换为 ISO 8601 字符串（如 2026-08-20T15:00:00），没提到就填 null。当前日期是 2026-08-19
4. priority 只能是"高""中""低"之一：用户语气强烈、说"很重要/加急/马上"等视为"高"，没说明视为"中"
5. 完全无关的话（没有任务）返回 {"todos":[]}`;

export async function POST(request: Request) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.error("parse-todo: 未配置 DEEPSEEK_API_KEY");
    return NextResponse.json(
      { error: "服务端未配置 DEEPSEEK_API_KEY" },
      { status: 500 }
    );
  }

  let text: string;
  try {
    const body = await request.json();
    text = body?.text;
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (!text || typeof text !== "string") {
    return NextResponse.json({ error: "缺少 text 参数" }, { status: 400 });
  }

  try {
    const requestBody = {
      model: DEEPSEEK_MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: text },
      ],
      temperature: 0.3,
      response_format: { type: "json_object" },
    };
    const resp = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      cache: "no-store",
      body: JSON.stringify(requestBody),
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      console.error("DeepSeek API error:", resp.status, errBody);
      return NextResponse.json(
        { error: `DeepSeek 调用失败（HTTP ${resp.status}）` },
        { status: 502 }
      );
    }

    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content ?? "";
    // 兼容模型直接返回数组或 {"todos": [...]}
    const parsed = JSON.parse(content);
    const todos = Array.isArray(parsed) ? parsed : parsed?.todos;
    if (!Array.isArray(todos)) {
      console.error("parse-todo: 模型返回格式不正确:", content);
      return NextResponse.json(
        { error: "模型返回格式不正确" },
        { status: 502 }
      );
    }

    // 规范化每条任务
    const normalized = todos.map((t: { text?: string; due_date?: string | null; priority?: string }) => ({
      text: typeof t?.text === "string" ? t.text.trim() : "",
      due_date: typeof t?.due_date === "string" && t.due_date ? t.due_date : null,
      priority: t?.priority === "高" || t?.priority === "低" ? t.priority : "中",
    })).filter((t: { text: string }) => t.text);

    return NextResponse.json({ todos: normalized });
  } catch (e) {
    console.error("parse-todo error:", e);
    return NextResponse.json({ error: "解析服务异常" }, { status: 500 });
  }
}
