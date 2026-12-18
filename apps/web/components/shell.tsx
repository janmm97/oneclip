"use client";

import { FolderOpen, Moon, Plus, Settings2, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandLogo } from "@/components/brand";
import { Button } from "@/components/ui";
import { THEME_KEY, type Theme } from "@/lib/theme";

function useTheme() {
  const [theme, setTheme] = useState<Theme>("dark");
  useEffect(() => setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark"), []);
  const set = (t: Theme) => {
    setTheme(t);
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {}
  };
  return [theme, set] as const;
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [theme, setTheme] = useTheme();
  const dark = theme === "dark";
  return (
    <>
      <header className="flex h-14 items-center gap-3 border-b border-white/15 bg-black px-4 text-sm text-white sm:gap-6 sm:px-7">
        <Link href="/" aria-label="OneClip home"><BrandLogo className="h-6 w-auto" /></Link>
        <nav aria-label="Main" className="flex flex-1 items-center gap-3 sm:gap-6">
          <Link href="/#projects" className="flex items-center gap-2 text-white/75 hover:text-white" aria-label="Projects">
            <FolderOpen className="size-4" /><span className="hidden sm:inline">Projects</span>
          </Link>
          <Link href="/setup" className="flex items-center gap-2 text-white/75 hover:text-white" aria-label="Setup">
            <Settings2 className="size-4" /><span className="hidden sm:inline">Setup</span>
          </Link>
          <Button className="ml-auto text-white/75 hover:bg-white/15 hover:text-white" size="icon" variant="ghost"
            aria-label={dark ? "Use light mode" : "Use dark mode"} onClick={() => setTheme(dark ? "light" : "dark")}>
            {dark ? <Sun /> : <Moon />}
          </Button>
          {path !== "/" && <Link href="/" className="flex items-center gap-1 rounded-md bg-white px-3 py-2 text-xs font-semibold text-black">
            <Plus className="size-4" />New<span className="hidden sm:inline">project</span>
          </Link>}
        </nav>
      </header>
      <main className={path.startsWith("/projects/") ? "px-3 pb-5 sm:px-5" : "px-4 py-8 sm:px-8"}>{children}</main>
    </>
  );
}
