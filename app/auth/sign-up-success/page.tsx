import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function Page() {
  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">注册成功！</CardTitle>
            <CardDescription>请查收确认邮件</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              你已注册成功。请先查收邮件并点击确认链接激活账号，然后再登录。
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
