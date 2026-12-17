import React, { useEffect, useState } from "react";
import {
  Cpu,
  Crop,
  FlaskConical,
  GraduationCap,
  Moon,
  PenTool,
  Scissors,
  Sun,
  Wrench,
} from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import { getSystemInfo, type SystemInfo } from "./lib/tauri";
import { useI18n } from "./lib/i18n";
import { ExtractPage } from "./pages/ExtractPage";
import { CropPage } from "./pages/CropPage";
import { TrainingPage } from "./pages/TrainingPage";
import { AnalysisPage } from "./pages/AnalysisPage";
import { EditPage } from "./pages/EditPage";
import { ToolboxPage } from "./pages/ToolboxPage";

type TabId = "extract" | "crop" | "training" | "analysis" | "edit" | "toolbox";

const THREADS_STORAGE_KEY = "leaftool.workerThreads";

export const App: React.FC = () => {
  const { locale, setLocale, t } = useI18n();
  const [tab, setTab] = useState<TabId>("extract");
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  );
  const [sysInfo, setSysInfo] = useState<SystemInfo>({
    cpu_cores: 4,
    recommended_threads: 2,
    version: "0.1.0",
  });
  const [workerThreads, setWorkerThreadsState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(THREADS_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1) return Math.floor(saved);
    } catch {
      /* ignore */
    }
    return 2;
  });

  const [activeSampleDir, setActiveSampleDir] = useState("");
  const [activeTrainingDir, setActiveTrainingDir] = useState("");
  const [activeModelPath, setActiveModelPath] = useState("");
  const [activeResultDir, setActiveResultDir] = useState("");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    getSystemInfo()
      .then((info) => {
        setSysInfo(info);
        setWorkerThreadsState((prev) => {
          try {
            const saved = Number(localStorage.getItem(THREADS_STORAGE_KEY));
            if (Number.isFinite(saved) && saved >= 1) {
              return Math.min(Math.max(1, Math.floor(saved)), info.cpu_cores);
            }
          } catch {
            /* ignore */
          }
          return Math.min(Math.max(1, info.recommended_threads || prev), info.cpu_cores);
        });
      })
      .catch(() => {
        /* 浏览器预览模式下保持默认值 */
      });
  }, []);

  const setWorkerThreads = (n: number) => {
    const clamped = Math.min(Math.max(1, Math.floor(n)), sysInfo.cpu_cores);
    setWorkerThreadsState(clamped);
    try {
      localStorage.setItem(THREADS_STORAGE_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  };

  const workflowItems: {
    id: TabId;
    step: string;
    label: string;
    icon: React.ReactNode;
    readyDot?: boolean;
  }[] = [
    {
      id: "extract",
      step: "01",
      label: t("nav.extract"),
      icon: <Scissors size={16} />,
      readyDot: Boolean(activeSampleDir),
    },
    {
      id: "crop",
      step: "02",
      label: t("nav.crop"),
      icon: <Crop size={16} />,
      readyDot: Boolean(activeTrainingDir),
    },
    {
      id: "training",
      step: "03",
      label: t("nav.training"),
      icon: <GraduationCap size={16} />,
      readyDot: Boolean(activeModelPath),
    },
    {
      id: "analysis",
      step: "04",
      label: t("nav.analysis"),
      icon: <FlaskConical size={16} />,
      readyDot: Boolean(activeResultDir),
    },
    {
      id: "edit",
      step: "05",
      label: t("nav.edit"),
      icon: <PenTool size={16} />,
    },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <BrandLogo size={34} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">FolioQuant</div>
            <div className="brand-sub">{t("brand.sub")}</div>
          </div>
        </div>

        <div className="sidebar-section-label">{t("nav.section.workflow")}</div>
        {workflowItems.map((item) => (
          <button
            key={item.id}
            className={`nav-btn ${tab === item.id ? "active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.readyDot && <span className="nav-status-dot" />}
            <span className="nav-step">{item.step}</span>
          </button>
        ))}

        <div className="sidebar-section-label" style={{ marginTop: 6 }}>
          {t("nav.section.utilities")}
        </div>
        <button
          className={`nav-btn ${tab === "toolbox" ? "active" : ""}`}
          onClick={() => setTab("toolbox")}
        >
          <Wrench size={16} />
          <span>{t("nav.toolbox")}</span>
        </button>

        <div className="sidebar-dock">
          <div className="dock-row">
            <div className="dock-label">
              <span>{t("dock.language")}</span>
            </div>
            <div className="segmented full">
              <button
                className={`segmented-btn ${locale === "zh" ? "active" : ""}`}
                onClick={() => setLocale("zh")}
              >
                中文
              </button>
              <button
                className={`segmented-btn ${locale === "en" ? "active" : ""}`}
                onClick={() => setLocale("en")}
              >
                EN
              </button>
            </div>
          </div>

          <div className="dock-row">
            <div className="dock-label">
              <span>{t("dock.appearance")}</span>
            </div>
            <div className="segmented full">
              <button
                className={`segmented-btn ${theme === "light" ? "active" : ""}`}
                onClick={() => setTheme("light")}
              >
                <Sun size={13} /> {t("dock.light")}
              </button>
              <button
                className={`segmented-btn ${theme === "dark" ? "active" : ""}`}
                onClick={() => setTheme("dark")}
              >
                <Moon size={13} /> {t("dock.dark")}
              </button>
            </div>
          </div>

          <div className="dock-row">
            <div className="dock-label">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <Cpu size={12} /> {t("dock.threads")}
              </span>
              <span className="mono" style={{ color: "var(--accent)" }}>
                {t("dock.threadsUnit", { n: workerThreads, max: sysInfo.cpu_cores })}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={sysInfo.cpu_cores}
              value={workerThreads}
              onChange={(e) => setWorkerThreads(Number(e.target.value))}
            />
          </div>

          <div className="sidebar-version">v{sysInfo.version}</div>
        </div>
      </aside>

      <main className="main-pane">
        <div style={{ display: tab === "extract" ? "block" : "none" }}>
          <ExtractPage
            active={tab === "extract"}
            initialSampleDir={activeSampleDir}
            workerThreads={workerThreads}
            maxCores={sysInfo.cpu_cores}
            onSampleDirChange={(dir) => setActiveSampleDir(dir)}
            onGoToTrainingPatches={(dir) => {
              setActiveSampleDir(dir);
              setTab("crop");
            }}
            onGoToAnalysis={(dir) => {
              setActiveSampleDir(dir);
              setTab("analysis");
            }}
          />
        </div>
        <div style={{ display: tab === "crop" ? "block" : "none" }}>
          <CropPage
            active={tab === "crop"}
            initialSourceDir={activeSampleDir}
            initialTrainingDir={activeTrainingDir}
            onTrainingDirChange={(dir) => setActiveTrainingDir(dir)}
            onGoToTraining={(dir) => {
              setActiveTrainingDir(dir);
              setTab("training");
            }}
          />
        </div>
        {tab === "training" && (
          <TrainingPage
            initialTrainingDir={activeTrainingDir}
            workerThreads={workerThreads}
            maxCores={sysInfo.cpu_cores}
            onWorkerThreadsChange={setWorkerThreads}
            onOpenCropper={(dir) => {
              if (dir) setActiveTrainingDir(dir);
              setTab("crop");
            }}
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
            initialImagesDir={activeSampleDir}
            workerThreads={workerThreads}
            maxCores={sysInfo.cpu_cores}
            onWorkerThreadsChange={setWorkerThreads}
            onAnalysisFinished={(dir) => setActiveResultDir(dir)}
            onOpenEdit={(dir) => {
              setActiveResultDir(dir);
              setTab("edit");
            }}
          />
        )}
        {tab === "edit" && <EditPage initialResultDir={activeResultDir} />}
        {tab === "toolbox" && (
          <ToolboxPage
            workerThreads={workerThreads}
            maxCores={sysInfo.cpu_cores}
            onWorkerThreadsChange={setWorkerThreads}
            onUseAsSampleDir={(dir) => setActiveSampleDir(dir)}
          />
        )}
      </main>
    </div>
  );
};

export default App;
