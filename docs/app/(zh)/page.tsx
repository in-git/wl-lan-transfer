import HomeView from "@/views/home";
import { softwareSchemas } from "@/lib/seo";

export default function ZhHome() {
  return <HomeView locale="zh" schema={softwareSchemas.zh} />;
}
