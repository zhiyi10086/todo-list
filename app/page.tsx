"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Clock, ImagePlus, Loader2, Mic, Pencil, Plus, Sparkles, Square, Trash2, X } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { LogoutButton } from "@/components/logout-button";

type Todo = {
  id: string;
  text: string;
  done: boolean;
  image_url: string | null;
  due_date: string | null;
  priority: string | null;
};

// 截止时间格式化：ISO → "8月20日 15:00" 风格
const formatDueDate = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// 便签黄 / 草绿 / 湖蓝 / 金 浅底色轮换
const NOTE_COLORS = [
  "bg-amber-100 border-amber-200",
  "bg-lime-100 border-lime-200",
  "bg-sky-100 border-sky-200",
  "bg-yellow-200 border-yellow-300",
];

// 轻微倾斜角度轮换，像随手贴上去的
const NOTE_TILTS = ["-rotate-2", "rotate-1", "-rotate-1", "rotate-2"];

// 错落排列的纵向偏移
const NOTE_OFFSETS = ["mt-0", "mt-6", "mt-2", "mt-8"];

export default function Home() {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [input, setInput] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [user, setUser] = useState<User | null>(null);
  // 正在上传附件的待办 id（用于禁用按钮 + 显示上传中）
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  // 当前要挂图片的待办
  const [uploadTarget, setUploadTarget] = useState<Todo | null>(null);
  // todo.id -> 签名预览 URL（私有 bucket 需要用签名 URL 展示）
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  // 点击放大的大图 URL
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  // AI 解析中（loading 状态，禁用按钮防重复点击）
  const [aiLoading, setAiLoading] = useState(false);
  // 语音输入：录音中 / 已录秒数 / 识别中
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  // 用当前登录态拉取「自己的」待办（RLS + 显式 user_id 条件双保险）
  const loadTodos = useCallback(async (uid: string) => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("todos")
      .select("id, text, done, image_url, due_date, priority")
      .eq("user_id", uid)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("加载待办失败:", error.message);
      return;
    }
    setTodos(
      (data ?? []).map((t) => ({
        ...t,
        image_url: t.image_url ?? null,
        due_date: t.due_date ?? null,
        priority: t.priority ?? null,
      }))
    );
  }, []);

  useEffect(() => {
    const supabase = createClient();

    supabase.auth.getUser().then(({ data }) => {
      const u = data.user;
      setUser(u);
      if (u) loadTodos(u.id);
    });

    // 登录状态变化（登录/登出）时同步数据
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null;
      setUser(u);
      if (u) {
        loadTodos(u.id);
      } else {
        setTodos([]);
      }
    });

    return () => subscription.unsubscribe();
  }, [loadTodos]);

  // Realtime：其他设备/标签页对本表数据的增删改，实时同步到当前视图
  // 注：订阅不带 filter（实测 filter 会阻断事件），隔离靠 RLS（用户只能看到自己的行）
  //     + 客户端回调里二次校验 user_id，双保险
  useEffect(() => {
    if (!user) return;
    const supabase = createClient();

    const channel = supabase
      .channel("todos-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "todos" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as Todo & { user_id?: string };
            if (row.user_id !== user.id) return;
            setTodos((prev) =>
              prev.some((t) => t.id === row.id)
                ? prev
                : [
                    ...prev,
                    {
                      id: row.id,
                      text: row.text,
                      done: row.done,
                      image_url: row.image_url ?? null,
                      due_date: row.due_date ?? null,
                      priority: row.priority ?? null,
                    },
                  ]
            );
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as Todo & { user_id?: string };
            if (row.user_id !== user.id) return;
            setTodos((prev) =>
              prev.map((t) =>
                t.id === row.id
                  ? {
                      ...t,
                      text: row.text,
                      done: row.done,
                      image_url: row.image_url ?? null,
                      due_date: row.due_date ?? null,
                      priority: row.priority ?? null,
                    }
                  : t
              )
            );
          } else if (payload.eventType === "DELETE") {
            const old = payload.old as { id: string };
            // delete 事件的 old 记录只有主键；本地只存自己的数据，按 id 移除即可
            setTodos((prev) => prev.filter((t) => t.id !== old.id));
            setSignedUrls((prev) => {
              const next = { ...prev };
              delete next[old.id];
              return next;
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  // 为有附件的待办生成签名预览 URL（私有 bucket 无法直接用 public URL 匿名访问）
  useEffect(() => {
    const supabase = createClient();
    todos.forEach((todo) => {
      if (todo.image_url && !signedUrls[todo.id]) {
        supabase.storage
          .from("my-todo")
          .createSignedUrl(todo.image_url, 60 * 60 * 24 * 7)
          .then(({ data, error }) => {
            if (!error && data) {
              setSignedUrls((prev) => ({ ...prev, [todo.id]: data.signedUrl }));
            }
          });
      }
    });
  }, [todos, signedUrls]);

  // 直接添加一条待办（原样保存，供两个入口共用）
  const addTodoRaw = async (rawText: string) => {
    if (!user) return false;
    const supabase = createClient();
    const { data, error } = await supabase
      .from("todos")
      .insert({ user_id: user.id, text: rawText })
      .select("id, text, done, image_url, due_date, priority")
      .single();

    if (error) {
      console.error("添加待办失败:", error.message);
      return false;
    }
    setTodos((prev) => [
      ...prev,
      {
        ...data,
        image_url: data.image_url ?? null,
        due_date: data.due_date ?? null,
        priority: data.priority ?? null,
      },
    ]);
    return true;
  };

  // 「直接添加」：不经过 AI，把输入的文字原样保存为一条普通待办
  const addTodo = async () => {
    // 未登录时先引导去登录页
    if (!user) {
      router.push("/auth/login");
      return;
    }
    const text = input.trim();
    if (!text) return;
    await addTodoRaw(text);
    setInput("");
  };

  // 「✨ AI 解析」：调服务端路由解析自然语言，多条任务逐条写入数据库；
  // 解析失败时提示并自动按「直接添加」处理，不打断使用
  const aiParse = async () => {
    // 未登录时先引导去登录页
    if (!user) {
      router.push("/auth/login");
      return;
    }
    const text = input.trim();
    if (!text) return;

    setAiLoading(true);
    let fallback = false;

    try {
      const resp = await fetch("/api/parse-todo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await resp.json();
      const tasks = Array.isArray(data?.todos) ? data.todos : null;

      if (!resp.ok || !tasks || tasks.length === 0) {
        fallback = true;
      } else {
        const supabase = createClient();
        const rows = tasks
          .map(
            (t: {
              text?: string;
              due_date?: string | null;
              priority?: string;
            }) => ({
              user_id: user.id,
              text: typeof t?.text === "string" ? t.text.trim() : "",
              due_date: t?.due_date ?? null,
              priority: t?.priority ?? "中",
            })
          )
          .filter((r: { text: string }) => r.text);

        if (rows.length === 0) {
          fallback = true;
        } else {
          const { data: inserted, error } = await supabase
            .from("todos")
            .insert(rows)
            .select("id, text, done, image_url, due_date, priority");

          if (error) {
            console.error("AI 解析结果写入失败:", error.message);
            fallback = true;
          } else {
            setTodos((prev) => [
              ...prev,
              ...(inserted ?? []).map((r) => ({
                ...r,
                image_url: r.image_url ?? null,
                due_date: r.due_date ?? null,
                priority: r.priority ?? null,
              })),
            ]);
            setInput("");
          }
        }
      }
    } catch (e) {
      console.error("AI 解析异常:", e);
      fallback = true;
    } finally {
      setAiLoading(false);
    }

    // 解析失败：提示 + 自动按「直接添加」处理（原样保存，不打断用户）
    if (fallback) {
      alert("AI 解析失败，已按普通待办添加");
      await addTodoRaw(text);
      setInput("");
    }
  };

  // 勾选完成 / 取消完成，更新状态并保存
  const toggleTodo = async (todo: Todo) => {
    const supabase = createClient();
    const { error } = await supabase
      .from("todos")
      .update({ done: !todo.done })
      .eq("id", todo.id);

    if (error) {
      console.error("更新完成状态失败:", error.message);
      return;
    }
    setTodos((prev) =>
      prev.map((t) => (t.id === todo.id ? { ...t, done: !todo.done } : t))
    );
  };

  // 删除待办并保存
  const deleteTodo = async (id: string) => {
    const supabase = createClient();
    const { error } = await supabase.from("todos").delete().eq("id", id);

    if (error) {
      console.error("删除待办失败:", error.message);
      return;
    }
    // 顺带清理该待办的附件文件（尽力而为）
    const todo = todos.find((t) => t.id === id);
    if (todo?.image_url) {
      await supabase.storage.from("my-todo").remove([todo.image_url]);
    }
    setTodos((prev) => prev.filter((t) => t.id !== id));
    setSignedUrls((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const startEdit = (todo: Todo) => {
    setEditingId(todo.id);
    setEditingText(todo.text);
  };

  // 保存编辑后的文本
  const saveEdit = async () => {
    const text = editingText.trim();
    if (editingId === null) return;

    if (text) {
      const supabase = createClient();
      const { error } = await supabase
        .from("todos")
        .update({ text })
        .eq("id", editingId);

      if (error) {
        console.error("编辑待办失败:", error.message);
      } else {
        setTodos((prev) =>
          prev.map((t) => (t.id === editingId ? { ...t, text } : t))
        );
      }
    }
    setEditingId(null);
    setEditingText("");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingText("");
  };

  // ===== 语音输入 =====
  const cleanupRecorder = () => {
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    recTimerRef.current = null;
    audioStreamRef.current?.getTracks().forEach((t) => t.stop());
    audioStreamRef.current = null;
    mediaRecorderRef.current = null;
  };

  // 组件卸载时兜底清理
  useEffect(() => () => cleanupRecorder(), []);

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      alert("当前浏览器不支持录音，请使用新版 Chrome / Edge");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        cleanupRecorder();
        void transcribeAudio();
      };
      recorder.start();
      setRecording(true);
      setRecSeconds(0);
      recTimerRef.current = setInterval(() => {
        setRecSeconds((s) => {
          if (s + 1 >= 60) {
            // 最长 60 秒自动停止，防止文件过大
            if (mediaRecorderRef.current?.state === "recording") {
              mediaRecorderRef.current.stop();
            }
            return s;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      console.error("麦克风权限被拒绝:", err);
      alert("无法访问麦克风，请检查浏览器权限设置后重试");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  // 上传音频到 /api/transcribe，把识别文字填入输入框（等用户确认/修改）
  const transcribeAudio = async () => {
    const blob = new Blob(chunksRef.current, { type: "audio/webm" });
    if (blob.size === 0) return;
    setTranscribing(true);
    try {
      const formData = new FormData();
      formData.append("file", blob, "recording.webm");
      const resp = await fetch("/api/transcribe", {
        method: "POST",
        body: formData,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.text) {
        alert("识别失败：" + (data?.error || "未知错误"));
      } else {
        setInput(data.text.trim());
      }
    } catch (e) {
      console.error("识别请求异常:", e);
      alert("识别失败，请重试");
    } finally {
      setTranscribing(false);
    }
  };

  // 上传图片附件：存到 my-todo/<uid>/<todo.id>.<ext>，路径写入 image_url
  const uploadImage = async (todo: Todo, file: File) => {
    if (!user) {
      router.push("/auth/login");
      return;
    }
    if (!file.type.startsWith("image/")) {
      alert("只能上传图片文件");
      return;
    }

    setUploadingId(todo.id);
    const supabase = createClient();
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `${user.id}/${todo.id}.${ext}`;

    // 换图时先删除旧附件（每条待办最多一个附件）
    if (todo.image_url) {
      await supabase.storage.from("my-todo").remove([todo.image_url]);
    }

    const { error: uploadError } = await supabase.storage
      .from("my-todo")
      .upload(path, file, { contentType: file.type, upsert: true });

    if (uploadError) {
      console.error("上传图片失败:", uploadError.message);
      alert("上传图片失败，请稍后重试");
      setUploadingId(null);
      return;
    }

    // 把附件路径保存到数据库
    const { error: dbError } = await supabase
      .from("todos")
      .update({ image_url: path })
      .eq("id", todo.id);

    if (dbError) {
      console.error("保存图片地址失败:", dbError.message);
      alert("保存图片地址失败，请稍后重试");
      setUploadingId(null);
      return;
    }

    // 立即生成签名预览 URL
    const { data: signed } = await supabase.storage
      .from("my-todo")
      .createSignedUrl(path, 60 * 60 * 24 * 7);
    if (signed) {
      setSignedUrls((prev) => ({ ...prev, [todo.id]: signed.signedUrl }));
    }
    setTodos((prev) =>
      prev.map((t) => (t.id === todo.id ? { ...t, image_url: path } : t))
    );
    setUploadingId(null);
  };

  const openFilePicker = (todo: Todo) => {
    setUploadTarget(todo);
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // 清空 value，允许再次选择同一个文件
    if (!file || !uploadTarget) return;
    await uploadImage(uploadTarget, file);
  };

  return (
    <main className="min-h-screen w-full bg-stone-50 px-6 py-10">
      <div className="mx-auto max-w-5xl">
        <div className="mb-8 flex items-center justify-between">
          <h1 className="text-3xl font-bold tracking-tight text-stone-800">
            我的 Todo List
          </h1>
          <div className="flex gap-2">
            {user ? (
              <LogoutButton />
            ) : (
              <>
                <Link
                  href="/auth/login"
                  className="rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 shadow-sm transition-colors hover:bg-stone-100"
                >
                  登录
                </Link>
                <Link
                  href="/auth/sign-up"
                  className="rounded-lg bg-stone-800 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-stone-700"
                >
                  注册
                </Link>
              </>
            )}
          </div>
        </div>

        {/* 隐藏的图片选择器（由「加个图片」按钮触发） */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* 顶部输入区：智能输入框 + AI 解析 / 直接添加 */}
        <div className="mb-12 flex flex-col gap-3 sm:flex-row">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addTodo()}
            placeholder="写一条待办，贴上去…（试试「明天买菜，后天交作业」让 AI 拆分）"
            className="flex-1 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-stone-800 shadow-sm outline-none focus:border-stone-500 focus:ring-2 focus:ring-stone-200"
          />
          <div className="flex gap-2">
            <button
              onClick={recording ? stopRecording : startRecording}
              disabled={transcribing}
              title={recording ? "点击停止录音" : "语音输入（最长 60 秒）"}
              className={`flex min-h-10 items-center justify-center gap-1.5 rounded-full border-2 px-4 text-sm font-medium shadow-[3px_3px_0_0_rgba(41,37,36,1)] transition-all hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-[2px_2px_0_0_rgba(41,37,36,1)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-x-0 disabled:hover:translate-y-0 disabled:hover:shadow-[3px_3px_0_0_rgba(41,37,36,1)] ${
                recording
                  ? "border-red-600 bg-red-600 text-white"
                  : "border-stone-800 bg-white text-stone-800"
              }`}
            >
              {transcribing ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  识别中…
                </>
              ) : recording ? (
                <>
                  <Square size={14} className="fill-current" />
                  {recSeconds}s
                </>
              ) : (
                <>
                  <Mic size={16} />
                  语音
                </>
              )}
            </button>
            <button
              onClick={aiParse}
              disabled={aiLoading}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-stone-800 px-4 text-sm font-medium text-white shadow-[3px_3px_0_0_rgba(41,37,36,1)] transition-all hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-[2px_2px_0_0_rgba(41,37,36,1)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-x-0 disabled:hover:translate-y-0 disabled:hover:shadow-[3px_3px_0_0_rgba(41,37,36,1)]"
            >
              {aiLoading ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  解析中…
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  AI 解析
                </>
              )}
            </button>
            <button
              onClick={addTodo}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-full border-2 border-stone-800 bg-white px-4 text-sm font-medium text-stone-800 shadow-[3px_3px_0_0_rgba(41,37,36,1)] transition-all hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-[2px_2px_0_0_rgba(41,37,36,1)]"
            >
              <Plus size={16} />
              直接添加
            </button>
          </div>
        </div>

        {/* 待办便签墙 */}
        {todos.length === 0 ? (
          <p
            className="mt-16 text-center text-2xl text-stone-400"
            style={{ fontFamily: '"Segoe Script", "Comic Sans MS", cursive' }}
          >
            {user ? "开始计划点什么吧" : "登录后制定Todo"}
          </p>
        ) : (
          <div className="flex flex-wrap items-start gap-6">
            {todos.map((todo, i) => {
              const color = NOTE_COLORS[i % NOTE_COLORS.length];
              const tilt = NOTE_TILTS[i % NOTE_TILTS.length];
              const offset = NOTE_OFFSETS[i % NOTE_OFFSETS.length];
              const isEditing = editingId === todo.id;
              const isUploading = uploadingId === todo.id;
              const thumbUrl = signedUrls[todo.id];

              return (
                <div
                  key={todo.id}
                  className={`group flex w-56 flex-col rounded-md border p-4 shadow-md transition-all duration-200 hover:rotate-0 hover:shadow-lg ${color} ${tilt} ${offset} ${
                    todo.done ? "opacity-50" : ""
                  }`}
                >
                  {isEditing ? (
                    <div className="flex flex-col gap-2">
                      <input
                        autoFocus
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveEdit();
                          if (e.key === "Escape") cancelEdit();
                        }}
                        className="w-full rounded border border-stone-300 bg-white/80 px-2 py-1 text-sm text-stone-800 outline-none focus:border-stone-500"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={saveEdit}
                          className="rounded p-1 text-stone-600 hover:bg-white/60 hover:text-green-700"
                          title="保存"
                        >
                          <Check size={16} />
                        </button>
                        <button
                          onClick={cancelEdit}
                          className="rounded p-1 text-stone-600 hover:bg-white/60 hover:text-red-600"
                          title="取消"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start gap-2">
                        <button
                          onClick={() => toggleTodo(todo)}
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                            todo.done
                              ? "border-stone-500 bg-stone-500 text-white"
                              : "border-stone-400 bg-white/60 hover:border-stone-600"
                          }`}
                          title={todo.done ? "标记为未完成" : "标记为完成"}
                        >
                          {todo.done && <Check size={14} />}
                        </button>
                        <span
                          className={`flex-1 break-words text-sm leading-6 text-stone-800 ${
                            todo.done ? "line-through" : ""
                          }`}
                        >
                          {todo.text}
                        </span>
                        <div className="flex shrink-0 flex-col gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            onClick={() => startEdit(todo)}
                            className="rounded p-1 text-stone-500 hover:bg-white/60 hover:text-stone-800"
                            title="编辑"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            onClick={() => deleteTodo(todo.id)}
                            className="rounded p-1 text-stone-500 hover:bg-white/60 hover:text-red-600"
                            title="删除"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {/* 截止时间 + 优先级标签 */}
                      {(todo.due_date || todo.priority) && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {todo.priority && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                todo.priority === "高"
                                  ? "bg-red-500/15 text-red-700"
                                  : todo.priority === "低"
                                  ? "bg-emerald-500/15 text-emerald-700"
                                  : "bg-orange-500/15 text-orange-700"
                              }`}
                            >
                              {todo.priority}优先级
                            </span>
                          )}
                          {todo.due_date && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-stone-800/10 px-2 py-0.5 text-xs text-stone-600">
                              <Clock size={12} />
                              {formatDueDate(todo.due_date)}
                            </span>
                          )}
                        </div>
                      )}

                      {/* 图片附件缩略图（点击放大查看） */}
                      {todo.image_url && thumbUrl && (
                        <button
                          onClick={() => setViewerUrl(thumbUrl)}
                          className="mt-3 block w-full overflow-hidden rounded-md border border-stone-400/60 bg-white/70 shadow-sm transition-transform hover:scale-[1.02]"
                          title="点击查看大图"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={thumbUrl}
                            alt={todo.text}
                            className="max-h-32 w-full object-cover"
                          />
                        </button>
                      )}

                      {/* 上传入口：胶囊按钮，墨线描边 + 硬边投影 */}
                      <button
                        onClick={() => openFilePicker(todo)}
                        disabled={isUploading}
                        className="mt-3 flex min-h-9 items-center justify-center gap-1.5 self-start rounded-full border-2 border-stone-800 bg-white px-4 py-1.5 text-sm font-medium text-stone-800 shadow-[3px_3px_0_0_rgba(41,37,36,1)] transition-all hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-[2px_2px_0_0_rgba(41,37,36,1)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-x-0 disabled:hover:translate-y-0 disabled:hover:shadow-[3px_3px_0_0_rgba(41,37,36,1)]"
                      >
                        {isUploading ? (
                          <>
                            <Loader2 size={16} className="animate-spin" />
                            上传中…
                          </>
                        ) : (
                          <>
                            <ImagePlus size={16} />
                            加个图片
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 图片放大查看（点击遮罩或右上角 × 关闭） */}
      {viewerUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/80 p-6"
          onClick={() => setViewerUrl(null)}
        >
          <button
            onClick={() => setViewerUrl(null)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white text-stone-800 shadow-lg transition-colors hover:bg-stone-200"
            title="关闭"
          >
            <X size={20} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={viewerUrl}
            alt="附件预览"
            className="max-h-[85vh] max-w-full rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </main>
  );
}
