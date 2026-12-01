"use client";

import {
  FlaskConical,
  Workflow,
  Sparkles,
  Brain,
  Settings,
  LayoutDashboard,
  Sliders,
  Search,
  BookOpen,
  ChevronLeft,
  FileSearch,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import { SidebarSpoiler } from "./SidebarSpoiler";
import { AMCoreLogo } from "@/components/ui/am-core-logo";
import { AMIcon } from "@/components/ui/am-icon";
import { AppearancePicker } from "./AppearancePicker";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiText } from "@/lib/ui-i18n";

export type PageId =
  | "dashboard"
  | "generation"
  | "crystals"
  | "import"
  | "chat"
  | "semanticplane"
  | "ragparametersv3"
  | "servicebay"
  | "combinatorialgenesis"
  | "amparameterscatalogue"
  | "combinatorialsynthesis"
  | "audioclaprag"
  | "audiotoparameter"
  | "amstage"
  | "automation"
  | "atomicagent"
  | "runinspector"
  | "metacrystalv3lab"
  | "whitespacediscovery"
  | "knowledgegraph"
  | "morphoacousticrag"
  | "crossmodalconsensus"
  | "vocalallocationmatrix"
  | "lexiconstatus"
  | "settings";

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ReactNode;
  description: string;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  {
    id: "dashboard",
    label: "AM-Core Dashboard",
    icon: <AMIcon name="dashboard" size="sm" className="sidebar-icon sidebar-icon-c1" />,
    description: "Статистика и последние алмазы",
  },
  {
    id: "amstage",
    label: "AM Tri-Modal Stage",
    icon: <AMIcon name="amStage" size="sm" className="sidebar-icon sidebar-icon-c6" />,
    description: "Semantic search with segmented CLAP/SigLIP2 analysis in one staged workspace",
  },
  {
    id: "automation",
    label: "Automation",
    icon: <Workflow className="h-4 w-4" />,
    description: "Build, run, inspect and continue durable AM-Stage automation chains",
  },
  {
    id: "atomicagent",
    label: "Atomic Agent",
    icon: <Brain className="h-4 w-4" />,
    description: "Task execution through the Atomic Agent runtime and approved MMSS tools",
  },
  {
    id: "runinspector",
    label: "Run Inspector",
    icon: <FileSearch className="h-4 w-4" />,
    description: "Read-only просмотр запусков AM-Stage, артефактов и выборочных проекций",
  },
  {
    id: "ragparametersv3",
    label: "AM-Core Engine",
    icon: <AMIcon name="engine" size="sm" className="sidebar-icon sidebar-icon-c2" />,
    description: "Unified search over the published catalogue, runtime atoms and published combinations",
  },
  {
    id: "servicebay",
    label: "Service Bay",
    icon: <AMIcon name="engine" size="sm" className="sidebar-icon sidebar-icon-c3" />,
    description: "Service Bay: index status, providers, logs and manual rebuilds",
  },
  {
    id: "audiotoparameter",
    label: "Audio-to-Parameter",
    icon: <AMIcon name="audioToParameter" size="sm" className="sidebar-icon sidebar-icon-c3" />,
    description: "Авто-разбивка аудио по таймингам с batch поиском и интерполяцией параметров",
  },
  {
    id: "audioclaprag",
    label: "Audio CLAP RAG",
    icon: <AMIcon name="clap" size="sm" className="sidebar-icon sidebar-icon-c4" />,
    description: "Cross-modal search of published parameters from an audio reference with LAION-CLAP",
  },
  {
    id: "morphoacousticrag",
    label: "Morpho-Acoustic RAG",
    icon: <AMIcon name="morpho" size="sm" className="sidebar-icon sidebar-icon-c5" />,
    description: "CPU-поиск опубликованных параметров по изображению через локальный SigLIP2",
  },
  {
    id: "vocalallocationmatrix",
    label: "AM-Vocal Morphology Matrix",
    icon: <AMIcon name="vocal" size="sm" className="sidebar-icon sidebar-icon-c6" />,
    description: "Целевой подбор языков, TECH4, FX4 и слоёв вокальной матрицы",
  },
  {
    id: "combinatorialgenesis",
    label: "Combinatorial Genesis",
    icon: <AMIcon name="genesis" size="sm" className="sidebar-icon sidebar-icon-c7" />,
    description: "Изолированная лаборатория новых комбинаций без прямой записи в опубликованный каталог",
  },
  {
    id: "combinatorialsynthesis",
    label: "Combinatorial Synthesis",
    icon: <AMIcon name="synthesis" size="sm" className="sidebar-icon sidebar-icon-c8" />,
    description: "Embedding-генерация, отбор и публикация новых параметров из Combinatorial Atoms",
  },
  {
    id: "amparameterscatalogue",
    label: "Каталог параметров",
    icon: <AMIcon name="settings" size="sm" className="sidebar-icon sidebar-icon-c2" />,
    description: "Полный каталог опубликованных параметров, пробелы, импорт и очередь изменений",
  },
  {
    id: "settings",
    label: "Настройки",
    icon: <AMIcon name="settings" size="sm" className="sidebar-icon sidebar-icon-c9" />,
    description: "Модели, провайдеры и параметры AM-Core",
  },
  { id: "whitespacediscovery", label: "White Space Discovery", icon: <AMIcon name="whiteSpace" size="sm" className="sidebar-icon" />, description: "Анализ пробелов AM-Core" },
  { id: "knowledgegraph", label: "Knowledge Graph", icon: <AMIcon name="knowledgeGraph" size="sm" className="sidebar-icon" />, description: "Граф связей AM-Core" },
  { id: "crossmodalconsensus", label: "Cross-Modal Consensus", icon: <AMIcon name="crossModal" size="sm" className="sidebar-icon" />, description: "Исследовательская мультимодальная верификация" },
];

const LEGACY_NAV_ITEMS: NavItem[] = [
  { id: "metacrystalv3lab", label: "Meta-Crystal V3 Lab", icon: <Brain className="h-4 w-4" />, description: "Мост от AM-Crystal к V3" },
];

interface SidebarProps {
  active: PageId;
  onNavigate: (page: PageId) => void;
  onClose?: () => void;
}

export function Sidebar({ active, onNavigate, onClose }: SidebarProps) {
  const t = useUiText();

  return (
    <aside className="app-sidebar w-64 shrink-0 border-r border-border flex flex-col h-screen sticky top-0">
      {/* Brand */}
      <div className="px-3 py-4 border-b border-border">
        <div className="flex items-center gap-2.5">
          <AMCoreLogo />
          <div>
            <div className="text-sm font-semibold tracking-tight text-glow-emerald">
              Abstract-Mindfreak
            </div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-widest">
              AM-Core · web
            </div>
          </div>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-2 py-3 overflow-y-auto">
        <div className="px-3 py-1.5 text-[10px] uppercase tracking-widest text-muted-foreground/70">
          AM-Core
        </div>
        <ul className="space-y-0.5">
          {PRIMARY_NAV_ITEMS.map((item) => (
            <li key={item.id}>
              <button
                onClick={() => onNavigate(item.id)}
                className={cn(
                  "w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-all duration-150 group",
                  active === item.id
                    ? "bg-primary/15 text-primary-foreground border border-primary/30 shadow-sm shadow-primary/10"
                    : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground border border-transparent",
                )}
                aria-current={active === item.id ? "page" : undefined}
                title={t(item.description)}
              >
                <Tooltip>
                <TooltipTrigger asChild><span
                  className={cn("sidebar-nav-icon",
                    "shrink-0 transition-colors",
                    active === item.id
                      ? "text-primary"
                      : "text-muted-foreground/70 group-hover:text-sidebar-accent-foreground",
                  )}
                >
                  {item.icon}
                </span></TooltipTrigger><TooltipContent side="right" className="max-w-xs">{t(item.description)}</TooltipContent></Tooltip>
                <span className="flex-1 text-left truncate">{t(item.label)}</span>
              </button>
            </li>
          ))}
        </ul>
        <SidebarSpoiler title={t("Архив / Legacy & Research")}>
          <ul className="space-y-0.5">
            {LEGACY_NAV_ITEMS.map((item) => (
              <li key={item.id}>
                <button onClick={() => onNavigate(item.id)} className={cn("w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm border transition-colors", active === item.id ? "bg-primary/15 border-primary/30 text-primary-foreground" : "border-transparent text-muted-foreground hover:bg-sidebar-accent")} title={t(item.description)}>
                  <Tooltip><TooltipTrigger asChild><span className="sidebar-nav-icon shrink-0">{item.icon}</span></TooltipTrigger><TooltipContent side="right" className="max-w-xs">{t(item.description)}</TooltipContent></Tooltip><span className="flex-1 truncate text-left">{t(item.label)}</span>
                </button>
              </li>
            ))}
          </ul>
        </SidebarSpoiler>
      </nav>

      {/* Status footer */}
      <div className="px-3 py-3 border-t border-border space-y-2">
        {onClose && <button onClick={onClose} className="mb-2 flex w-full items-center justify-center gap-2 rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground hover:bg-sidebar-accent"><ChevronLeft className="h-3.5 w-3.5" />{t("Скрыть панель")}</button>}
        <AppearancePicker page={active} />
      </div>
    </aside>
  );
}
