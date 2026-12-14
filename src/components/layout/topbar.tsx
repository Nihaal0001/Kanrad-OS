"use client"

import Link from "@/components/portal/link"
import { Bell, Check, ChevronDown, Moon, Search, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import { confirmSignOut } from "@/lib/unsaved-changes"

import { usePortal, usePortalHref } from "@/components/portal/portal-context"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  production_manager: "Production Manager",
  inventory_manager: "Inventory Manager",
  qc_head: "QC Head",
  floor_supervisor: "Floor Supervisor",
  worker: "Worker",
}

interface UserProfile {
  id: string
  full_name: string
  role: string
  avatar_url: string | null
}

interface TopbarProps {
  onMenuClick: () => void
  onSearchClick?: () => void
  unreadCount?: number
  userProfile: UserProfile
  canSwitchSection: boolean
}

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase()
}

function SectionSwitcher({ canSwitchSection }: { canSwitchSection: boolean }) {
  const portal = usePortal()
  const currentSection = portal === "cooker" ? "Cookers" : "Houseware"

  if (!canSwitchSection) {
    return (
      <div className="flex h-10 shrink-0 flex-col justify-center rounded-lg border border-border/70 bg-background/70 px-3 leading-tight" aria-label={`Current section: ${currentSection}`}>
        <span className="text-[10px] text-muted-foreground">Section</span>
        <span className="text-xs font-semibold text-foreground">{currentSection}</span>
      </div>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className="h-10 shrink-0 gap-2 rounded-lg border-border/70 bg-background/70 px-3 text-left"
          aria-label={`Current section: ${currentSection}. Change section`}
        >
          <span className="flex flex-col items-start leading-tight">
            <span className="text-[10px] text-muted-foreground">Section</span>
            <span className="text-xs font-semibold text-foreground">{currentSection}</span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuLabel>Change section</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(["Houseware", "Cookers"] as const).map((section) => (
          <DropdownMenuItem key={section} asChild>
            {/* A full page load is required when moving between portal schemas. */}
            <a href={section === "Cookers" ? "/cookers" : "/"} aria-current={currentSection === section ? "page" : undefined}>
              <span className="flex-1">{section}</span>
              {currentSection === section && <Check className="h-4 w-4" aria-hidden="true" />}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function UserMenu({
  userProfile,
  nextThemeLabel,
  setTheme,
  size,
  canSwitchSection,
}: {
  userProfile: UserProfile
  nextThemeLabel: string
  setTheme: (theme: string) => void
  size: "sm" | "lg"
  canSwitchSection: boolean
}) {
  const portal = usePortal()
  const href = usePortalHref()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={size === "sm"
            ? "relative ml-1 h-8 w-8 rounded-full"
            : "h-10 w-10 shrink-0 rounded-full border border-border/70 bg-background/70 p-0"
          }
          aria-label="User menu"
        >
          <Avatar className={size === "sm" ? "h-8 w-8" : "h-9 w-9"}>
            <AvatarImage src={userProfile.avatar_url ?? ""} alt={userProfile.full_name} />
            <AvatarFallback className="bg-sidebar-accent text-sidebar-accent-foreground text-xs font-semibold">
              {getInitials(userProfile.full_name)}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={size === "sm" ? "end" : "start"} className="w-52">
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium text-foreground">{userProfile.full_name}</p>
          <p className="text-xs text-muted-foreground">{ROLE_LABELS[userProfile.role] ?? userProfile.role}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings">Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={() => setTheme(nextThemeLabel === "Dark Mode" ? "dark" : "light")}
        >
          {nextThemeLabel}
        </DropdownMenuItem>
        {canSwitchSection && <DropdownMenuSeparator />}
        {canSwitchSection && <DropdownMenuItem asChild>
          {/* Plain anchor on purpose: switching portals must be a full page load into the other portal */}
          <a href={portal === "cooker" ? "/" : "/cookers"}>
            {portal === "cooker" ? "Switch to Houseware" : "Switch to Cookers"}
          </a>
        </DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive cursor-pointer"
          onSelect={async () => {
            if (!confirmSignOut()) return
            await fetch(href("/api/auth/logout"), { method: "POST" })
            window.location.replace(new URL("/auth/login", window.location.origin))
          }}
        >
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Topbar({ onMenuClick, onSearchClick, unreadCount = 0, userProfile, canSwitchSection }: TopbarProps) {
  const { theme, setTheme } = useTheme()
  const nextThemeLabel = theme === "dark" ? "Light Mode" : "Dark Mode"
  void onMenuClick

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-card px-4 py-3 lg:px-6 lg:py-0">
      <div className="hidden h-16 items-center justify-between gap-4 lg:flex">
        <div className="flex items-center gap-3">
          <SectionSwitcher canSwitchSection={canSwitchSection} />
          <Button
            variant="outline"
            className="h-9 w-64 items-center justify-between gap-2 rounded-lg px-3 text-sm text-muted-foreground"
            onClick={onSearchClick}
          >
            <div className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              <span>Search…</span>
            </div>
            <kbd className="pointer-events-none hidden h-5 select-none items-center gap-1 rounded border border-border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground sm:flex">
              ⌘K
            </kbd>
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label="Toggle dark mode"
          >
            <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
            <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="relative"
            aria-label="Notifications"
            asChild
          >
            <Link href="/notifications">
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Link>
          </Button>

          <UserMenu userProfile={userProfile} nextThemeLabel={nextThemeLabel} setTheme={setTheme} size="sm" canSwitchSection={canSwitchSection} />
        </div>
      </div>

      <div className="flex flex-col gap-2 lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <SectionSwitcher canSwitchSection={canSwitchSection} />
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="relative h-10 w-10 shrink-0 rounded-full border border-border/70 bg-background/70 backdrop-blur-sm"
              aria-label="Notifications"
              asChild
            >
              <Link href="/notifications">
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </Link>
            </Button>
            <UserMenu userProfile={userProfile} nextThemeLabel={nextThemeLabel} setTheme={setTheme} size="lg" canSwitchSection={canSwitchSection} />
          </div>
        </div>
        <Button
          variant="outline"
          className="h-9 w-full items-center justify-center gap-2 rounded-full border-border/70 bg-background/70 text-sm text-muted-foreground backdrop-blur-sm"
          onClick={onSearchClick}
        >
          <Search className="h-4 w-4" />
          <span>Search</span>
        </Button>
      </div>
    </header>
  )
}
