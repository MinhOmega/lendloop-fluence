import { LiveBoard } from "@/components/board";
import { PublicBoard } from "@/components/public-board";
import { appConfig } from "./server-config";

export default function Home() {
  return appConfig ? <LiveBoard /> : <PublicBoard setup />;
}
