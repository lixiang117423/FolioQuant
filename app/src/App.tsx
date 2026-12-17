import React, { useEffect, useState } from "react";
import {
  FlaskConical,
  GraduationCap,
  Moon,
  PenTool,
  Sun,
  Wrench,
} from "lucide-react";
import { getSystemInfo, type SystemInfo } from "./lib/tauri";
import { TrainingPage } from "./pages/TrainingPage";
import { AnalysisPage } from "./pages/AnalysisPage";
import { EditPage } from "./pages/EditPage";
import { ToolboxPage } from "./pages/ToolboxPage";

type TabId = "training" | "analysis" | "edit" | "toolbox";

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>("training");
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  );
  const [sysInfo, setSysInfo] = useState<SystemInfo>({
    cpu_cores: 4,
    recommended_threads: 2,
    version: "0.1.0",
  });
  const [activeModelPath, setActiveModelPath] = useState("");
  const [activeResultDir, setActiveResultDir] = useState("");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    getSystemInfo()
      .then(setSysInfo)
      .catch(() => {
        /* 浏览器预览模式下保持默认值 */
      });
  }, []);

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "training", label: "Training", icon: <GraduationCap size={16} /> },
    { id: "analysis", label: "Analysis", icon: <FlaskConical size={16} /> },
    { id: "edit", label: "Edit Workbench", icon: <PenTool size={16} /> },
    { id: "toolbox", label: "Toolbox", icon: <Wrench size={16} /> },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-title">
            <span className="brand-dot" /> LeAFtool-rs
          </div>
          <div className="brand-sub">Lesion Area Finding · Rust Core</div>
        </div>

        {navItems.map((item) => (
          <button
            key={item.id}
            className={`nav-btn ${tab === item.id ? "active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}

        <div className="sidebar-footer">
          <button
            className="btn btn-sm"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
            {theme === "light" ? "Dark Mode" : "Light Mode"}
          </button>
          <div className="mono">
            v{sysInfo.version} · {sysInfo.cpu_cores} cores
          </div>
        </div>
      </aside>

      <main className="main-pane">
        {tab === "training" && (
          <TrainingPage
            onModelTrained={(p) => setActiveModelPath(p)}
            onGoToAnalysis={(p) => {
              setActiveModelPath(p);
              setTab("analysis");
            }}
          />
        )}
        {tab === "analysis" && (
          <AnalysisPage
            initialModelPath={activeModelPath}
            recommendedThreads={sysInfo.recommended_threads}
            maxCores={sysInfo.cpu_cores}
            onAnalysisFinished={(dir) => setActiveResultDir(dir)}
            onOpenEdit={(dir) => {
              setActiveResultDir(dir);
              setTab("edit");
            }}
          />
        )}
        {tab === "edit" && <EditPage initialResultDir={activeResultDir} />}
        {tab === "toolbox" && <ToolboxPage />}
      </main>
    </div>
  );
};

export default App;
