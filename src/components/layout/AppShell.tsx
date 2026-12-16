"use client";

import { Sidebar, type PageId } from "./Sidebar";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronRight } from "@/components/icons";
import { PageRenderer } from "./PageRenderer";
import { UiLocaleProvider } from "@/lib/ui-i18n";
import { AutomationStatusSummary } from "./AutomationStatusSummary";
import { NeedleLauncher, NeedlePanel } from "@/components/needle/NeedlePanel";

function pathnameToPage(pathname: string): PageId {
  if (pathname === "/am-parameters-catalogue") return "amparameterscatalogue";
  if (pathname === "/rag-parameters-v3" || pathname === "/am-core") {
    return "ragparametersv3";
  }
  if (pathname === "/service-bay") return "servicebay";

  if (pathname === "/combinatorial-genesis") {
    return "combinatorialgenesis";
  }

  if (pathname === "/combinatorial-synthesis") {
    return "combinatorialsynthesis";
  }

  if (pathname === "/audio-clap-rag") {
    return "audioclaprag";
  }

  if (
    pathname === "/audio-to-parameter" ||
    pathname === "/audio-to-parameter-rag-segments"
  ) {
    return "audiotoparameter";
  }

  if (pathname === "/am-stage") return "amstage";
  if (pathname === "/automation") return "automation";
  if (pathname === "/lexicon-status") return "lexiconstatus";

  if (pathname === "/meta-crystal-v3-lab") {
    return "metacrystalv3lab";
  }

  if (pathname === "/white-space-discovery") {
    return "whitespacediscovery";
  }
  if (pathname === "/knowledge-graph") {
    return "knowledgegraph";
  }
  if (pathname === "/morpho-acoustic-rag") {
    return "morphoacousticrag";
  }
  if (pathname === "/cross-modal-consensus") {
    return "crossmodalconsensus";
  }
  if (pathname === "/vocal-allocation-matrix" || pathname === "/am-vocal-morphology-matrix") return "vocalallocationmatrix";

  return "dashboard";
}

type RenderingPreferences = { disableCustomSidebarIcons: boolean; disableColorPresets: boolean };
type SavedRenderingPreferences = { customIcons: boolean; colorPresets: boolean };

export function AppShell({ initialLanguage, initialRenderingPreferences, savedRenderingPreferences }: { initialLanguage: "en" | "ru" | "de"; initialRenderingPreferences: RenderingPreferences; savedRenderingPreferences: SavedRenderingPreferences }) {
  return <UiLocaleProvider initialLanguage={initialLanguage}><AppShellContent initialRenderingPreferences={initialRenderingPreferences} savedRenderingPreferences={savedRenderingPreferences} /></UiLocaleProvider>;
}

function AppShellContent({ initialRenderingPreferences, savedRenderingPreferences }: { initialRenderingPreferences: RenderingPreferences; savedRenderingPreferences: SavedRenderingPreferences }) {
  const pathname = usePathname();
  const router = useRouter();
  const [activePage, setActivePage] = useState<PageId>("dashboard");
  const [inspectorReturnPage, setInspectorReturnPage] = useState<PageId>("dashboard");
  const inspectorReturnHref = useRef("/");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [needleOpen, setNeedleOpen] = useState(false);

  useLayoutEffect(() => {
    const root = document.documentElement;
    let effective = { ...initialRenderingPreferences };
    try {
      const cached = JSON.parse(localStorage.getItem("am_ui_rendering_preferences") ?? "null") as Partial<RenderingPreferences> | null;
      if (!savedRenderingPreferences.customIcons && typeof cached?.disableCustomSidebarIcons === "boolean") effective.disableCustomSidebarIcons = cached.disableCustomSidebarIcons;
      if (!savedRenderingPreferences.colorPresets && typeof cached?.disableColorPresets === "boolean") effective.disableColorPresets = cached.disableColorPresets;
    } catch { /* use server values or safe defaults */ }
    root.dataset.customIconsDisabled = String(effective.disableCustomSidebarIcons);
    root.dataset.colorPresetsDisabled = String(effective.disableColorPresets);
  }, [savedRenderingPreferences, initialRenderingPreferences]);

  useEffect(() => {
    let live = true;
    void fetch("/api/ui-preferences", { cache: "no-store" }).then((response) => response.json()).then((value) => {
      if (!live) return;
      const preferences = { disableCustomSidebarIcons: value.disableCustomSidebarIcons === true, disableColorPresets: value.disableColorPresets === true };
      try {
        const cached = JSON.parse(localStorage.getItem("am_ui_rendering_preferences") ?? "null") as Partial<RenderingPreferences> | null;
        if (value.hasSavedCustomSidebarIcons !== true && typeof cached?.disableCustomSidebarIcons === "boolean") preferences.disableCustomSidebarIcons = cached.disableCustomSidebarIcons;
        if (value.hasSavedColorPresets !== true && typeof cached?.disableColorPresets === "boolean") preferences.disableColorPresets = cached.disableColorPresets;
      } catch { /* use the current server defaults */ }
      document.documentElement.dataset.customIconsDisabled = String(preferences.disableCustomSidebarIcons);
      document.documentElement.dataset.colorPresetsDisabled = String(preferences.disableColorPresets);
      try { localStorage.setItem("am_ui_rendering_preferences", JSON.stringify(preferences)); } catch { /* API storage remains authoritative */ }
      window.dispatchEvent(new Event("appearance:changed"));
      window.dispatchEvent(new CustomEvent("ui-preferences:changed", { detail: preferences }));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [savedRenderingPreferences]);

  useEffect(() => {
    if (pathname !== "/") return;
    const page = new URLSearchParams(window.location.search).get("page") as PageId | null;
    if (!page) return;
    const timer = window.setTimeout(() => setActivePage(page), 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  const handleNavigate = (page: PageId) => {
    if (page === "runinspector") {
      const currentUrl = new URL(window.location.href);
      const queryPage = currentUrl.searchParams.get("page") as PageId | null;
      const currentPage = pathname !== "/" ? pathnameToPage(pathname) : queryPage ?? activePage;
      const safeReturnPage = currentPage === "runinspector" ? "dashboard" : currentPage;
      inspectorReturnHref.current = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
      setInspectorReturnPage(safeReturnPage);
      setActivePage("runinspector");
      router.push("/?page=runinspector");
      return;
    }
    setActivePage(page);

    if (page === "ragparametersv3") {
      router.push("/am-core");
      return;
    }

    if (page === "servicebay") {
      router.push("/service-bay");
      return;
    }

    if (page === "amparameterscatalogue") {
      router.push("/am-parameters-catalogue");
      return;
    }

    if (page === "combinatorialgenesis") {
      router.push("/combinatorial-genesis");
      return;
    }

    if (page === "combinatorialsynthesis") {
      router.push("/combinatorial-synthesis");
      return;
    }

    if (page === "audioclaprag") {
      router.push("/audio-clap-rag");
      return;
    }

    if (page === "audiotoparameter") {
      router.push("/audio-to-parameter-rag-segments");
      return;
    }

    if (page === "amstage") {
      router.push("/am-stage");
      return;
    }

    if (page === "automation") {
      router.push("/automation");
      return;
    }


    if (page === "metacrystalv3lab") {
      router.push("/meta-crystal-v3-lab");
      return;
    }

    if (page === "whitespacediscovery") {
      router.push("/white-space-discovery");
      return;
    }
    if (page === "knowledgegraph") {
      router.push("/knowledge-graph");
      return;
    }
    if (page === "morphoacousticrag") {
      router.push("/morpho-acoustic-rag");
      return;
    }
    if (page === "crossmodalconsensus") {
      router.push("/cross-modal-consensus");
      return;
    }
    if (page === "vocalallocationmatrix") { router.push("/am-vocal-morphology-matrix"); return; }

    if (page === "dashboard") router.push("/");
    else router.push(`/?page=${encodeURIComponent(page)}`);
  };

  return (
    <div className="min-h-screen flex">
      {sidebarOpen ? (
        <Sidebar active={pathnameToPage(pathname) === "dashboard" ? activePage : pathnameToPage(pathname)} onNavigate={handleNavigate} onClose={() => setSidebarOpen(false)} />
      ) : (
        <button type="button" onClick={() => setSidebarOpen(true)} className="fixed left-3 top-3 z-50 flex h-9 items-center gap-1 rounded-md border border-border bg-background/90 px-2 text-xs text-muted-foreground shadow-lg backdrop-blur hover:bg-accent" title="Показать боковую панель">
          <ChevronRight className="h-4 w-4" /><span className="hidden sm:inline">Меню</span>
        </button>
      )}
      <main className={`flex-1 min-w-0 flex flex-col app-shell-main ${sidebarOpen ? "" : "sidebar-collapsed"}`}>
        <AutomationStatusSummary />
      <PageRenderer
        activePage={activePage === "runinspector" ? inspectorReturnPage : pathnameToPage(pathname) === "dashboard" ? activePage : pathnameToPage(pathname)}
        setActivePage={handleNavigate}
      />
      </main>
      <NeedleLauncher onClick={() => setNeedleOpen(true)} />
      <NeedlePanel open={needleOpen} onOpenChange={setNeedleOpen} />
      {activePage === "runinspector" ? (
        <div className="fixed inset-0 z-[100] bg-background">
          <PageRenderer activePage="runinspector" setActivePage={handleNavigate} onBackFromRunInspector={() => {
            setActivePage(inspectorReturnPage);
            router.push(inspectorReturnHref.current || "/");
          }} />
        </div>
      ) : null}
    </div>
  );
}
