import HomePage from "@/components/HomePage";
import { softwareSchemas } from "@/lib/seo";

export default function EnHome() {
  return <HomePage locale="en" schema={softwareSchemas.en} />;
}
