import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen w-full bg-stone-50">
      <header className="border-b border-stone-200">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center px-6">
          <Link
            href="/"
            className="flex items-center gap-1.5 text-sm text-stone-500 transition-colors hover:text-stone-900"
          >
            <ArrowLeft size={16} />
            返回首页
          </Link>
        </div>
      </header>
      <div className="flex min-h-[calc(100vh-3.5rem)] w-full items-center justify-center p-6 md:p-10">
        {children}
      </div>
    </div>
  );
}
