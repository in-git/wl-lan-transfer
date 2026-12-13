import HomePage from "@/components/HomePage";
import { softwareSchemas } from "@/lib/seo";

export default function ZhHome() {
  return <HomePage locale="zh" schema={softwareSchemas.zh} />;
}
