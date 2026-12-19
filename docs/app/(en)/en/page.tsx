import HomeView from "@/views/home";
import { softwareSchemas } from "@/lib/seo";

export default function EnHome() {
  return <HomeView locale="en" schema={softwareSchemas.en} />;
}
