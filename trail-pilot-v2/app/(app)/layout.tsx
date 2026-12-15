import "./app.css";
import "./plan.css";
import "./xray.css";
import "./motion.css";
import "./infotip.css";
import "./features.css";
import "./features2.css";
import "./terrains.css";
import "./motion2.css";
import "./graphcards.css";
import "./fuel.css";
import "./season.css";
import "./season-plan.css";
import "./night.css";
import "../glass-theme.css";
import "../modes.css";
import "./bottomnav.css";
import "./panels.css";
import "./motion3.css";
import ErrorReporter from "@/components/ErrorReporter";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <><ErrorReporter />{children}</>;
}
