"use client";

import { useState, useEffect, useMemo, useRef, useId, type ReactNode } from "react";
import type React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
    FileText,
    Search,
    Plus,
    RotateCcw,
    MoreHorizontal,
    List,
    LayoutGrid,
    Trash2,
    Copy,
    X,
    ArrowUpRight,
    Edit2,
    PanelLeft,
    ChevronDown,
    Bookmark,
    FolderPlus,
    MoveRight,
    Clock,
    GripVertical,
    Download,
    LogOut,
    LayoutDashboard,
    ArrowUp,
    ArrowDown,
    Lock,
    Server,
    CloudUpload,
    RefreshCw,
    ExternalLink,
    Laptop,
    type LucideIcon
} from "lucide-react";
import { parseFdx } from "@/editor/format/fdx";
import { parseFountain } from "@/editor/format/fountain";
import { SyncModal } from "@/components/SyncModal";
import { BuildFooter } from "@/components/BuildFooter";
import { WayditorMark } from "@/components/WayditorMark";
import { Dialog, useConfirm } from "@/components/Dialog";
import { useMenuKeyboard } from "@/hooks/useMenuKeyboard";
import { announce } from "@/lib/a11y";
import { useWayditorAuth } from "@/components/AuthProvider";
import { ScriptApiClient } from "@/lib/ScriptApiClient";
import { exportToFdx } from "@/editor/format/fdx";
import { exportToFountain } from "@/editor/format/fountain";
import { normalizeScreenplayScope } from "@/contracts/screenplay";
import type { ScriptDocument, Shelf } from "@/types/script";

const DEFAULT_SCRIPT_CONTENT = {
    type: "doc",
    content: [
        {
            type: "sceneHeading",
            content: [{ type: "text", text: "INT. SCENE - DAY" }]
        }
    ]
};

function computeShelfCounts(scripts: ScriptDocument[], shelves: Shelf[]): Record<string, number> {
    const counts: Record<string, number> = { all: 0, unfiled: 0 };
    for (const s of shelves) counts[s.id] = 0;
    for (const sc of scripts) {
        counts.all = (counts.all || 0) + 1;
        if (sc.shelfId && counts[sc.shelfId] !== undefined) {
            counts[sc.shelfId] = (counts[sc.shelfId] || 0) + 1;
        } else {
            counts.unfiled = (counts.unfiled || 0) + 1;
        }
    }
    return counts;
}

export function ScriptDashboard() {
    const router = useRouter();
    const { auth, user, isServerMode, displayName, syncStatus, logout } = useWayditorAuth();
    const [scripts, setScripts] = useState<ScriptDocument[]>([]);
    const [shelves, setShelves] = useState<Shelf[]>([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [activeFilterId, setActiveFilterId] = useState<string>("all");
    const [isGridView, setIsGridView] = useState(false);
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);

    // user profile menu state
    const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
    const profileTriggerRef = useRef<HTMLButtonElement>(null);

    // drag and drop visual reordering states
    const [draggedScriptId, setDraggedScriptId] = useState<string | null>(null);
    const [dragOverShelfId, setDragOverShelfId] = useState<string | null>(null);
    const [dragOverScriptId, setDragOverScriptId] = useState<string | null>(null);
    const [dragPosition, setDragPosition] = useState<"before" | "after" | null>(null);
    const draggedScriptIdRef = useRef<string | null>(null);
    const isDraggingRef = useRef<boolean>(false);

    // dialog & menu states
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [isSyncOpen, setIsSyncOpen] = useState(false);
    const [newTitle, setNewTitle] = useState("");
    const [newScope, setNewScope] = useState<"local" | "server">(isServerMode ? "server" : "local");
    const [targetShelfIdForCreate, setTargetShelfIdForCreate] = useState<string>("");

    // shelf management dialogs
    const [isCreateShelfOpen, setIsCreateShelfOpen] = useState(false);
    const [newShelfName, setNewShelfName] = useState("");
    const [renamingShelf, setRenamingShelf] = useState<Shelf | null>(null);
    const [renameShelfValue, setRenameShelfValue] = useState("");
    const [shelfMenuOpenId, setShelfMenuOpenId] = useState<string | null>(null);

    // script move to shelf dialog
    const [movingScript, setMovingScript] = useState<ScriptDocument | null>(null);

    // script context menu & rename
    const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
    const [renamingScript, setRenamingScript] = useState<ScriptDocument | null>(null);
    const [renameValue, setRenameValue] = useState("");

    const { confirm, confirmDialog } = useConfirm();

    // close sidebar by default on narrow viewports
    useEffect(() => {
        if (window.matchMedia("(max-width: 767px)").matches) setIsSidebarOpen(false);
    }, []);

    useEffect(() => {
        setNewScope(isServerMode ? "server" : "local");
    }, [isServerMode]);

    const isNarrowScreen = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

    const selectFilter = (filterId: string) => {
        setActiveFilterId(filterId);
        if (isNarrowScreen()) setIsSidebarOpen(false);
    };

    const refreshData = async () => {
        const [listedScripts, listedShelves] = await Promise.all([
            ScriptApiClient.listScripts().catch(() => []),
            ScriptApiClient.listShelves().catch(() => [])
        ]);

        const mappedScripts: ScriptDocument[] = listedScripts.map((s) => ({
            id: s.id,
            title: s.title,
            author: s.owner?.username || "",
            lastModified: new Date(s.updatedAt).getTime(),
            shelfId: s.shelfId,
            scope: normalizeScreenplayScope(s.scope),
            category: "mine",
            wordCount: s.wordCount,
            sceneCount: s.sceneCount
        }));

        const seenShelfIds = new Set<string>();
        const mappedShelves: Shelf[] = [];
        for (const sh of listedShelves) {
            if (seenShelfIds.has(sh.id)) continue;
            seenShelfIds.add(sh.id);
            mappedShelves.push({
                id: sh.id,
                name: sh.name,
                createdAt: new Date(sh.createdAt).getTime()
            });
        }

        setScripts(mappedScripts);
        setShelves(mappedShelves);
    };

    useEffect(() => {
        void refreshData();
    }, [isServerMode, user?.id, syncStatus.dataRevision]);

    // auto close context menus on outside click
    useEffect(() => {
        if (!menuOpenId && !shelfMenuOpenId && !isProfileMenuOpen) return;
        const handleOutsideClick = () => {
            setMenuOpenId(null);
            setShelfMenuOpenId(null);
            setIsProfileMenuOpen(false);
        };
        window.addEventListener("click", handleOutsideClick);
        return () => window.removeEventListener("click", handleOutsideClick);
    }, [menuOpenId, shelfMenuOpenId, isProfileMenuOpen]);

    const handleOpenScript = (id: string) => {
        if (isDraggingRef.current) return;
        router.push(`/editor/?id=${encodeURIComponent(id)}`);
    };

    const handleCreateScript = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        const title = newTitle.trim() || "Untitled Screenplay";
        const targetShelf = targetShelfIdForCreate || null;
        const created = await ScriptApiClient.createScript({
            title,
            shelfId: targetShelf,
            scope: newScope === "server" && isServerMode ? "server" : "local"
        });
        setIsCreateOpen(false);
        setNewTitle("");
        setNewScope(isServerMode ? "server" : "local");
        setTargetShelfIdForCreate("");
        handleOpenScript(created.id);
    };

    const handleDashboardFileDrop = async (e: React.DragEvent) => {
        const file = e.dataTransfer.files?.[0];
        if (!file || !/\.(fountain|fdx|txt)$/i.test(file.name)) return;
        e.preventDefault();
        const raw = await file.text();
        if (!raw) return;
        const isFdx = file.name.toLowerCase().endsWith(".fdx");
        const content = isFdx ? parseFdx(raw) : parseFountain(raw);
        const title = file.name.replace(/\.(fountain|fdx|txt)$/i, "") || "Imported Script";
        const created = await ScriptApiClient.createScript({
            title,
            content,
            scope: "local"
        });
        announce(`Imported ${title} as local-only script`);
        handleOpenScript(created.id);
    };

    const openCreateForShelf = (shelfId: string) => {
        setTargetShelfIdForCreate(shelfId);
        setNewTitle("");
        setNewScope(isServerMode ? "server" : "local");
        setIsCreateOpen(true);
    };

    const handleDuplicateScript = async (id: string) => {
        await ScriptApiClient.duplicateScript(id);
        await refreshData();
        setMenuOpenId(null);
        announce("Screenplay duplicated");
    };

    const handleDeleteScript = async (script: ScriptDocument) => {
        setMenuOpenId(null);
        const ok = await confirm({
            title: "Delete screenplay?",
            message:
                script.scope === "server"
                    ? `"${script.title}" will be deleted from this device and your server space. This cannot be undone.`
                    : `"${script.title}" will be permanently deleted from this device.`,
            confirmLabel: "Delete screenplay",
            destructive: true
        });
        if (!ok) return;
        await ScriptApiClient.deleteScript(script.id);
        await refreshData();
        announce(`"${script.title}" deleted`);
    };

    const handleSaveRenameScript = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!renamingScript) return;
        const trimmed = renameValue.trim();
        if (trimmed) {
            await ScriptApiClient.updateScript(renamingScript.id, { title: trimmed });
            await refreshData();
        }
        setRenamingScript(null);
    };

    const handleCreateShelf = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = newShelfName.trim();
        if (trimmed) {
            await ScriptApiClient.createShelf({ name: trimmed });
            await refreshData();
            setNewShelfName("");
            setIsCreateShelfOpen(false);
        }
    };

    const handleSaveRenameShelf = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!renamingShelf) return;
        const trimmed = renameShelfValue.trim();
        if (trimmed) {
            await ScriptApiClient.renameShelf(renamingShelf.id, trimmed);
            await refreshData();
        }
        setRenamingShelf(null);
    };

    const handleDeleteShelf = async (shelf: Shelf, e?: React.MouseEvent) => {
        if (e) {
            e.stopPropagation();
            e.preventDefault();
        }
        setShelfMenuOpenId(null);
        const count = shelfCountMap[shelf.id] || 0;
        const ok = await confirm({
            title: "Delete shelf?",
            message:
                count > 0
                    ? `The shelf "${shelf.name}" will be deleted. Its ${count} ${count === 1 ? "screenplay moves" : "screenplays move"} to Unfiled.`
                    : `The shelf "${shelf.name}" will be deleted.`,
            confirmLabel: "Delete shelf",
            destructive: true
        });
        if (!ok) return;
        await ScriptApiClient.deleteShelf(shelf.id);
        if (activeFilterId === shelf.id) {
            setActiveFilterId("all");
        }
        await refreshData();
        announce(`Shelf "${shelf.name}" deleted`);
    };

    const handleExportScriptFdx = async (script: ScriptDocument) => {
        const full = await ScriptApiClient.getScript(script.id).catch(() => null);
        const content = full?.content || script.content || DEFAULT_SCRIPT_CONTENT;
        const xml = exportToFdx(content, script.title, script.author || displayName);
        const blob = new Blob([xml], { type: "application/xml" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${script.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.fdx`;
        a.click();
        URL.revokeObjectURL(url);
        setMenuOpenId(null);
    };

    const handleExportScriptFountain = async (script: ScriptDocument) => {
        const full = await ScriptApiClient.getScript(script.id).catch(() => null);
        const content = full?.content || script.content || DEFAULT_SCRIPT_CONTENT;
        const text = exportToFountain(content, script.title, script.author || displayName);
        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${script.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.fountain`;
        a.click();
        URL.revokeObjectURL(url);
        setMenuOpenId(null);
    };

    const handleMoveToShelf = async (targetShelfId: string | null) => {
        if (!movingScript) return;
        const scriptId = movingScript.id;
        const normalizedShelfId = targetShelfId === "unfiled" || targetShelfId === "all" ? null : targetShelfId;
        setMovingScript(null);

        setScripts((prev) => prev.map((s) => (s.id === scriptId ? { ...s, shelfId: normalizedShelfId, lastModified: Date.now() } : s)));
        await ScriptApiClient.updateScript(scriptId, { shelfId: normalizedShelfId });
        await refreshData();
    };

    // drag and drop handlers for shelf assignment
    const handleDragStart = (e: React.DragEvent, scriptId: string) => {
        draggedScriptIdRef.current = scriptId;
        isDraggingRef.current = true;
        e.dataTransfer.setData("text/plain", scriptId);
        e.dataTransfer.effectAllowed = "move";
        setDraggedScriptId(scriptId);
    };

    const handleDragEnd = () => {
        draggedScriptIdRef.current = null;
        setTimeout(() => {
            isDraggingRef.current = false;
        }, 150);
        setDraggedScriptId(null);
        setDragOverShelfId(null);
        setDragOverScriptId(null);
        setDragPosition(null);
    };

    const handleShelfDragOver = (e: React.DragEvent, shelfId: string | null) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        const key = shelfId || "unfiled";
        if (dragOverShelfId !== key) setDragOverShelfId(key);
    };

    const handleScriptDragOver = (e: React.DragEvent, scriptId: string) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";

        const currentDragged = draggedScriptIdRef.current || draggedScriptId;
        if (currentDragged === scriptId) return;

        const rect = e.currentTarget.getBoundingClientRect();
        const pos = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
        if (dragOverScriptId !== scriptId || dragPosition !== pos) {
            setDragOverScriptId(scriptId);
            setDragPosition(pos);
        }
    };

    const handleDropOnShelfContainer = async (e: React.DragEvent, targetShelfId: string | null) => {
        e.preventDefault();
        e.stopPropagation();
        const scriptId = draggedScriptIdRef.current || draggedScriptId || e.dataTransfer.getData("text/plain");
        if (!scriptId) {
            handleDragEnd();
            return;
        }
        const normalizedShelfId = targetShelfId === "unfiled" || targetShelfId === "all" ? null : targetShelfId;
        setScripts((prev) => prev.map((s) => (s.id === scriptId ? { ...s, shelfId: normalizedShelfId, lastModified: Date.now() } : s)));
        handleDragEnd();
        await ScriptApiClient.updateScript(scriptId, { shelfId: normalizedShelfId });
        await refreshData();
    };

    const handleDropOnScript = async (e: React.DragEvent, targetScriptId: string, targetShelfId: string | null) => {
        e.preventDefault();
        e.stopPropagation();
        const scriptId = draggedScriptIdRef.current || draggedScriptId || e.dataTransfer.getData("text/plain");
        if (!scriptId || scriptId === targetScriptId) {
            handleDragEnd();
            return;
        }
        const normalizedShelfId = targetShelfId === "unfiled" || targetShelfId === "all" ? null : targetShelfId;
        setScripts((prev) => {
            const dragged = prev.find((s) => s.id === scriptId);
            if (!dragged) return prev;
            const updated = { ...dragged, shelfId: normalizedShelfId, lastModified: Date.now() };
            const withoutDragged = prev.filter((s) => s.id !== scriptId);
            const targetIdx = withoutDragged.findIndex((s) => s.id === targetScriptId);
            if (targetIdx !== -1) {
                const insertIdx = dragPosition === "before" ? targetIdx : targetIdx + 1;
                withoutDragged.splice(insertIdx, 0, updated);
            } else {
                withoutDragged.push(updated);
            }
            return withoutDragged;
        });
        handleDragEnd();
        await ScriptApiClient.updateScript(scriptId, { shelfId: normalizedShelfId });
        await refreshData();
    };

    const shelfMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const s of shelves) map.set(s.id, s.name);
        return map;
    }, [shelves]);

    const localScriptsCount = useMemo(() => scripts.filter((s) => (s.scope ?? "local") === "local").length, [scripts]);
    const serverScriptsCount = useMemo(() => scripts.filter((s) => s.scope === "server").length, [scripts]);

    const shelfCountMap = computeShelfCounts(scripts, shelves);

    const searchFilteredScripts = useMemo(() => {
        let scoped = scripts;
        if (activeFilterId === "personal") {
            scoped = scripts.filter((s) => (s.scope ?? "local") === "local");
        } else if (activeFilterId === "server") {
            scoped = scripts.filter((s) => s.scope === "server");
        }
        if (!searchQuery.trim()) return scoped;
        const q = searchQuery.toLowerCase();
        return scoped.filter((s) => s.title.toLowerCase().includes(q) || (s.logline && s.logline.toLowerCase().includes(q)));
    }, [scripts, searchQuery, activeFilterId]);

    const displayShelves = useMemo(() => {
        if (activeFilterId === "all") return shelves;
        if (activeFilterId === "personal" || activeFilterId === "server") {
            return shelves.filter((sh) => searchFilteredScripts.some((sc) => sc.shelfId === sh.id));
        }
        return shelves.filter((s) => s.id === activeFilterId);
    }, [shelves, activeFilterId, searchFilteredScripts]);

    const unfiledScripts = useMemo(() => searchFilteredScripts.filter((s) => !s.shelfId), [searchFilteredScripts]);

    const recentlyEditedScripts = useMemo(() => {
        return [...searchFilteredScripts].sort((a, b) => b.lastModified - a.lastModified).slice(0, 4);
    }, [searchFilteredScripts]);

    const formatTimestamp = (timestamp: number) => {
        const diffSec = Math.floor((Date.now() - timestamp) / 1000);
        if (diffSec < 60) return "Just now";
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) return `${diffMin}m ago`;
        const diffHr = Math.floor(diffMin / 60);
        if (diffHr < 24) return `${diffHr}h ago`;
        return new Date(timestamp).toLocaleDateString([], { month: "short", day: "numeric" });
    };

    const handleReorderScript = (script: ScriptDocument, list: ScriptDocument[], index: number, direction: -1 | 1) => {
        const neighbor = list[index + direction];
        setMenuOpenId(null);
        if (!neighbor) return;
        setScripts((prev) => {
            const without = prev.filter((s) => s.id !== script.id);
            const targetIdx = without.findIndex((s) => s.id === neighbor.id);
            if (targetIdx === -1) return prev;
            without.splice(direction === -1 ? targetIdx : targetIdx + 1, 0, script);
            return without;
        });
        announce(`"${script.title}" moved ${direction === -1 ? "up" : "down"}`);
    };

    const scriptHref = (id: string) => `/editor?id=${encodeURIComponent(id)}`;

    // the title is a real link stretched over the whole card, so cards open with the keyboard and support
    // open-in-new-tab, while the card itself stays draggable for pointer users
    const renderScriptLink = (script: ScriptDocument, className: string) => (
        <Link
            href={scriptHref(script.id)}
            draggable={false}
            onClick={(e) => {
                if (isDraggingRef.current) e.preventDefault();
            }}
            className={`outline-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] ${className}`}
        >
            {script.title}
        </Link>
    );

    const renderScriptMenu = (script: ScriptDocument, list: ScriptDocument[], index: number) => (
        <DashboardMenu
            label={`Actions for ${script.title}`}
            open={menuOpenId === script.id}
            onOpenChange={(open) => {
                setMenuOpenId(open ? script.id : null);
                if (open) {
                    setShelfMenuOpenId(null);
                    setIsProfileMenuOpen(false);
                }
            }}
        >
            <DashboardMenuItem icon={ArrowUpRight} href={scriptHref(script.id)}>
                Open
            </DashboardMenuItem>
            {index > 0 && (
                <DashboardMenuItem icon={ArrowUp} onSelect={() => handleReorderScript(script, list, index, -1)}>
                    Move up
                </DashboardMenuItem>
            )}
            {index < list.length - 1 && (
                <DashboardMenuItem icon={ArrowDown} onSelect={() => handleReorderScript(script, list, index, 1)}>
                    Move down
                </DashboardMenuItem>
            )}
            <DashboardMenuItem
                icon={MoveRight}
                onSelect={() => {
                    setMovingScript(script);
                    setMenuOpenId(null);
                }}
            >
                Move to Shelf...
            </DashboardMenuItem>
            <DashboardMenuItem
                icon={Edit2}
                onSelect={() => {
                    setRenamingScript(script);
                    setRenameValue(script.title);
                    setMenuOpenId(null);
                }}
            >
                Rename
            </DashboardMenuItem>
            <DashboardMenuItem icon={Copy} onSelect={() => void handleDuplicateScript(script.id)}>
                Duplicate
            </DashboardMenuItem>
            <div role="separator" className="border-t border-[#33353a] my-1" />
            {script.scope === "server" ? (
                <>
                    <DashboardMenuItem
                        icon={Copy}
                        onSelect={() => {
                            setMenuOpenId(null);
                            void ScriptApiClient.saveLocalCopy(script.id).then(() => {
                                announce("Saved local-only copy");
                                return refreshData();
                            });
                        }}
                    >
                        Save Local Copy
                    </DashboardMenuItem>
                    <DashboardMenuItem
                        icon={Lock}
                        onSelect={() => {
                            setMenuOpenId(null);
                            void confirm({
                                title: "Move script to Local Only?",
                                message:
                                    "This keeps the script on this device only and removes it from your server space on the next sync.",
                                confirmLabel: "Move to Local"
                            }).then((ok) => {
                                if (!ok) return;
                                void ScriptApiClient.updateScript(script.id, { scope: "local" }).then(() => {
                                    announce("Moved to Local Only");
                                    return refreshData();
                                });
                            });
                        }}
                    >
                        Move to Local Only
                    </DashboardMenuItem>
                </>
            ) : isServerMode ? (
                <>
                    <DashboardMenuItem
                        icon={CloudUpload}
                        onSelect={() => {
                            setMenuOpenId(null);
                            void confirm({
                                title: "Move script to Server Space?",
                                message: `"${script.title}" will move from Personal (Local Only) into your server account so it syncs across devices.`,
                                confirmLabel: "Move to Server"
                            }).then((ok) => {
                                if (!ok) return;
                                void ScriptApiClient.syncLocalScriptToServer(script.id, { move: true })
                                    .then(() => {
                                        announce("Script moved to Server Space");
                                        return refreshData();
                                    })
                                    .catch((err) => {
                                        announce(err instanceof Error ? err.message : "Upload failed");
                                    });
                            });
                        }}
                    >
                        Move to Server Space
                    </DashboardMenuItem>
                    <DashboardMenuItem
                        icon={Copy}
                        onSelect={() => {
                            setMenuOpenId(null);
                            void ScriptApiClient.syncLocalScriptToServer(script.id, { move: false })
                                .then(() => {
                                    announce("Uploaded copy to Server Space");
                                    return refreshData();
                                })
                                .catch((err) => {
                                    announce(err instanceof Error ? err.message : "Upload failed");
                                });
                        }}
                    >
                        Upload Copy to Server
                    </DashboardMenuItem>
                </>
            ) : (
                <DashboardMenuItem
                    icon={Server}
                    onSelect={() => {
                        setMenuOpenId(null);
                        setIsSyncOpen(true);
                    }}
                >
                    Connect Server to Sync...
                </DashboardMenuItem>
            )}
            <div role="separator" className="border-t border-[#33353a] my-1" />
            <DashboardMenuItem icon={Download} onSelect={() => void handleExportScriptFdx(script)}>
                Export (.fdx)
            </DashboardMenuItem>
            <DashboardMenuItem icon={Download} onSelect={() => void handleExportScriptFountain(script)}>
                Export (.fountain)
            </DashboardMenuItem>
            <div role="separator" className="border-t border-[#33353a] my-1" />
            <DashboardMenuItem icon={Trash2} destructive onSelect={() => void handleDeleteScript(script)}>
                Delete
            </DashboardMenuItem>
        </DashboardMenu>
    );

    const renderScopePill = (scope?: ScriptDocument["scope"]) =>
        scope === "server" ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300 shrink-0">
                Server
            </span>
        ) : (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#27292c] border border-[#33353a] text-[10px] font-mono text-zinc-400 shrink-0">
                Local
            </span>
        );

    const renderScriptItem = (script: ScriptDocument, shelfId: string | null, list: ScriptDocument[], index: number) => {
        const isDragging = draggedScriptId === script.id;
        const isHovered = dragOverScriptId === script.id;
        const isTargetBefore = isHovered && dragPosition === "before";
        const isTargetAfter = isHovered && dragPosition === "after";
        const dragProps = {
            draggable: true,
            onDragStart: (e: React.DragEvent) => handleDragStart(e, script.id),
            onDragEnd: handleDragEnd,
            onDragOver: (e: React.DragEvent) => handleScriptDragOver(e, script.id),
            onDrop: (e: React.DragEvent) => void handleDropOnScript(e, script.id, shelfId)
        };
        const focusRing = "has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-[#4c8aec]";

        if (isGridView) {
            return (
                <li
                    key={script.id}
                    {...dragProps}
                    className={`wd-card group p-4 bg-[#111215] hover:bg-[#191b21] border rounded-xl select-none cursor-grab active:cursor-grabbing flex flex-col justify-between h-36 relative ${focusRing} ${
                        isDragging
                            ? "opacity-30 border-dashed border-[#4c8aec] scale-[0.98]"
                            : isHovered
                              ? "border-[#4c8aec] ring-1 ring-[#4c8aec]"
                              : "border-[#24262d] hover:border-[#3e424f]"
                    }`}
                >
                    <div>
                        <div className="flex items-center justify-between mb-2.5">
                            <div className="flex items-center gap-2 pointer-events-none" aria-hidden="true">
                                <GripVertical className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                <div className="flex flex-col gap-[3px] w-7 p-1 rounded bg-[#0a0b0d] border border-[#24262d]">
                                    <span className="h-[1.5px] w-full bg-zinc-400/70" />
                                    <span className="h-[1.5px] w-3/4 bg-zinc-600/70" />
                                    <span className="h-[1.5px] w-1/2 self-center bg-zinc-500/70" />
                                </div>
                            </div>
                            <div className="relative z-10">{renderScriptMenu(script, list, index)}</div>
                        </div>
                        <h3 className="text-sm font-semibold text-zinc-100 group-hover:text-white tracking-tight line-clamp-2 leading-snug">
                            {renderScriptLink(script, "")}
                        </h3>
                    </div>

                    <div className="text-[11px] font-mono text-zinc-500 pt-2 border-t border-[#202229] flex items-center justify-between gap-2 pointer-events-none">
                        <span>
                            <span className="sr-only">Edited </span>
                            {formatTimestamp(script.lastModified)}
                        </span>
                        {renderScopePill(script.scope)}
                    </div>
                </li>
            );
        }

        return (
            <li
                key={script.id}
                {...dragProps}
                className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-lg select-none cursor-grab active:cursor-grabbing transition-all relative ${focusRing} ${
                    isDragging ? "opacity-30 border border-dashed border-[#4c8aec] bg-[#4c8aec]/10 scale-[0.99]" : "hover:bg-[#27292c]"
                } ${
                    isTargetBefore
                        ? "before:absolute before:top-0 before:left-2 before:right-2 before:h-0.5 before:bg-[#2f6fd6] before:rounded-full before:shadow-[0_0_8px_#4c8aec]"
                        : ""
                } ${
                    isTargetAfter
                        ? "after:absolute after:bottom-0 after:left-2 after:right-2 after:h-0.5 after:bg-[#2f6fd6] after:rounded-full after:shadow-[0_0_8px_#4c8aec]"
                        : ""
                }`}
            >
                <div className="flex items-center gap-2.5 min-w-0">
                    <GripVertical className="w-3.5 h-3.5 text-zinc-400 shrink-0 hidden sm:block transition-colors" aria-hidden="true" />
                    <FileText className="w-4 h-4 text-zinc-400 group-hover:text-zinc-200 shrink-0" aria-hidden="true" />
                    {renderScriptLink(script, "text-sm font-medium text-zinc-200 group-hover:text-white truncate")}
                </div>

                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                    {renderScopePill(script.scope)}
                    <span className="text-xs font-mono text-zinc-400 hidden sm:flex items-center gap-1.5 pointer-events-none">
                        <Clock className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                        <span className="sr-only">Edited </span>
                        <span>{formatTimestamp(script.lastModified)}</span>
                    </span>

                    <div className="relative z-10">{renderScriptMenu(script, list, index)}</div>
                </div>
            </li>
        );
    };

    return (
        <div
            onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) e.preventDefault();
            }}
            onDrop={(e) => void handleDashboardFileDrop(e)}
            className="script-dashboard flex flex-col h-dvh bg-[#0f1012] text-zinc-200 select-none overflow-hidden font-sans text-sm"
        >
            {/* Top Application Header */}
            <header className="min-h-[48px] pt-[env(safe-area-inset-top)] px-2.5 sm:px-4 bg-[#111215] border-b border-[#24262d] flex items-center justify-between gap-2 text-sm text-zinc-300 shrink-0 z-30">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <button
                        type="button"
                        onClick={() => setIsSidebarOpen((prev) => !prev)}
                        aria-label="Sidebar"
                        aria-expanded={isSidebarOpen}
                        aria-controls="dashboard-sidebar"
                        className={`wd-press p-1.5 rounded-lg shrink-0 cursor-pointer ${
                            isSidebarOpen ? "text-white bg-[#1e2027]" : "text-zinc-400 hover:text-white hover:bg-[#1e2027]"
                        }`}
                        title={isSidebarOpen ? "Hide sidebar" : "Show sidebar"}
                    >
                        <PanelLeft className="w-4 h-4" />
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                        <WayditorMark size={20} className="rounded-[3px] border border-[#2a2d36] shrink-0" />
                        <span className="font-semibold text-zinc-100 tracking-[0.14em] text-xs sm:text-[13px] whitespace-nowrap">
                            WAYDITOR
                        </span>
                    </div>

                    <button
                        type="button"
                        onClick={() => setIsSyncOpen(true)}
                        title={isServerMode ? `Server: ${auth.serverUrl}` : "Switch between Local Mode and Server Mode"}
                        className="wd-press inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#181a1f] hover:bg-[#22252d] border border-[#262932] text-[10px] font-mono uppercase tracking-wider text-zinc-300 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                        {isServerMode ? (
                            <>
                                <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                        syncStatus.phase === "error" || syncStatus.conflictCount > 0
                                            ? "bg-amber-400"
                                            : syncStatus.phase === "syncing"
                                              ? "bg-blue-400 animate-pulse"
                                              : "bg-emerald-400"
                                    }`}
                                />
                                <span>Server</span>
                            </>
                        ) : (
                            <>
                                <Lock className="w-2.5 h-2.5 text-[#60a5fa]" />
                                <span>Local</span>
                            </>
                        )}
                    </button>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                    <button
                        type="button"
                        onClick={() => {
                            if (isServerMode) {
                                void ScriptApiClient.syncWithServer()
                                    .then(() => refreshData())
                                    .catch(() => refreshData());
                            } else {
                                void refreshData();
                            }
                            announce("Refreshing scripts");
                        }}
                        aria-label="Refresh scripts"
                        className="p-1.5 text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c] rounded-lg transition-colors shrink-0"
                        title={isServerMode ? "Sync and refresh scripts" : "Refresh scripts"}
                    >
                        <RotateCcw className={`w-4 h-4 ${syncStatus.phase === "syncing" ? "animate-spin" : ""}`} />
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            setTargetShelfIdForCreate("");
                            setIsCreateOpen(true);
                        }}
                        className="wd-press inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold shadow-xs bg-[#2f6fd6] hover:bg-[#3b7be0] text-white whitespace-nowrap shrink-0 cursor-pointer"
                        title="Create Screenplay"
                    >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span className="sm:hidden">New</span>
                        <span className="hidden sm:inline">Create Screenplay</span>
                    </button>
                </div>
            </header>

            {/* Main Layout: Left Sidebar + Center Stage */}
            <div className="flex flex-1 min-h-0 overflow-hidden relative">
                {isSidebarOpen && (
                    <div
                        aria-hidden="true"
                        onClick={() => setIsSidebarOpen(false)}
                        className="md:hidden fixed inset-0 z-30 bg-black/60 backdrop-blur-xs"
                    />
                )}
                {/* Left Navigation (drawer on mobile, docked on md+) */}
                {isSidebarOpen && (
                    <aside
                        id="dashboard-sidebar"
                        aria-label="Library"
                        className="wd-drawer-left fixed inset-y-0 left-0 z-40 w-[min(17rem,84vw)] md:static md:w-60 bg-[#111215] border-r border-[#24262d] flex flex-col justify-between shrink-0 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto shadow-2xl md:shadow-none"
                    >
                        <div className="space-y-3">
                            {/* Account / Local Profile Switcher */}
                            <div
                                className="relative"
                                onKeyDown={(e) => {
                                    if (e.key === "Escape" && isProfileMenuOpen) {
                                        e.preventDefault();
                                        setIsProfileMenuOpen(false);
                                        profileTriggerRef.current?.focus();
                                    }
                                }}
                            >
                                <button
                                    ref={profileTriggerRef}
                                    type="button"
                                    aria-expanded={isProfileMenuOpen}
                                    aria-controls="dashboard-profile-panel"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setIsProfileMenuOpen((prev) => !prev);
                                    }}
                                    className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-[#27292c] cursor-pointer transition-colors group text-left"
                                >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <div className="w-7 h-7 rounded-full bg-[#4c8aec]/20 text-[#60a5fa] flex items-center justify-center font-bold text-xs shrink-0 uppercase">
                                            {displayName.slice(0, 2)}
                                        </div>
                                        <div className="min-w-0">
                                            <div className="text-sm font-medium text-zinc-200 group-hover:text-white truncate">
                                                {displayName}
                                            </div>
                                            <div className="text-[11px] text-zinc-400 truncate">
                                                {isServerMode && user
                                                    ? `@${user.username} (${user.role === "admin" ? "Admin" : "Server"})`
                                                    : "Local Mode"}
                                            </div>
                                        </div>
                                    </div>
                                    <ChevronDown
                                        className={`w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-300 transition-transform ${
                                            isProfileMenuOpen ? "rotate-180" : ""
                                        }`}
                                    />
                                </button>

                                {/* Profile Dropdown Menu */}
                                {isProfileMenuOpen && (
                                    <div
                                        id="dashboard-profile-panel"
                                        role="menu"
                                        onClick={(e) => e.stopPropagation()}
                                        className="absolute left-0 top-full mt-1.5 w-full bg-[#212326] border border-[#33353a] rounded-xl shadow-2xl p-1.5 z-50 text-xs animate-in fade-in slide-in-from-top-1 select-none"
                                    >
                                        <div className="px-2.5 py-2 border-b border-[#33353a]">
                                            <div className="font-semibold text-zinc-100 truncate">{displayName}</div>
                                            <div className="text-[11px] text-zinc-400 font-mono truncate mt-0.5">
                                                {isServerMode ? auth.serverUrl : "Device storage only"}
                                            </div>
                                        </div>

                                        <div className="py-1 space-y-0.5">
                                            <button
                                                type="button"
                                                role="menuitem"
                                                onClick={() => {
                                                    setIsProfileMenuOpen(false);
                                                    setIsSyncOpen(true);
                                                    if (isNarrowScreen()) setIsSidebarOpen(false);
                                                }}
                                                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-[#27292c] transition-colors text-left"
                                            >
                                                {isServerMode ? (
                                                    <Server className="w-3.5 h-3.5 text-emerald-400" />
                                                ) : (
                                                    <Laptop className="w-3.5 h-3.5 text-[#60a5fa]" />
                                                )}
                                                <span>{isServerMode ? "Server & Sync Settings" : "Connect to Server / Mode"}</span>
                                            </button>

                                            {isServerMode && (
                                                <button
                                                    type="button"
                                                    role="menuitem"
                                                    onClick={() => {
                                                        setIsProfileMenuOpen(false);
                                                        void ScriptApiClient.syncWithServer()
                                                            .then((n) => {
                                                                announce(`Synced ${n} server script(s)`);
                                                                return refreshData();
                                                            })
                                                            .catch((err) => {
                                                                announce(err instanceof Error ? err.message : "Sync failed");
                                                            });
                                                    }}
                                                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-[#27292c] transition-colors text-left"
                                                >
                                                    <RefreshCw className="w-3.5 h-3.5 text-[#60a5fa]" />
                                                    <span>Sync Now</span>
                                                </button>
                                            )}

                                            {isServerMode && auth.serverUrl && (
                                                <button
                                                    type="button"
                                                    role="menuitem"
                                                    onClick={() => {
                                                        setIsProfileMenuOpen(false);
                                                        window.open(auth.serverUrl, "_blank", "noopener,noreferrer");
                                                    }}
                                                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-[#27292c] transition-colors text-left"
                                                >
                                                    <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                                                    <span>Open Account Portal</span>
                                                </button>
                                            )}
                                        </div>

                                        {isServerMode && (
                                            <div className="pt-1 border-t border-[#33353a]">
                                                <button
                                                    type="button"
                                                    role="menuitem"
                                                    onClick={() => {
                                                        setIsProfileMenuOpen(false);
                                                        void logout().then(() => refreshData());
                                                    }}
                                                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors text-left"
                                                >
                                                    <LogOut className="w-3.5 h-3.5" />
                                                    <span>Sign Out (Local Mode)</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Primary Navigation Links */}
                            <nav aria-label="Script filters" className="space-y-1">
                                <button
                                    type="button"
                                    aria-current={activeFilterId === "all" ? "page" : undefined}
                                    onClick={() => selectFilter("all")}
                                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                        activeFilterId === "all"
                                            ? "bg-[#27292c] text-[#60a5fa]"
                                            : "text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c]"
                                    }`}
                                >
                                    <div className="flex items-center gap-2.5">
                                        <LayoutDashboard
                                            className={`w-4 h-4 ${activeFilterId === "all" ? "text-[#60a5fa]" : "text-zinc-400"}`}
                                        />
                                        <span>Dashboard</span>
                                    </div>
                                    <span className="text-[10px] font-mono text-zinc-500">{scripts.length}</span>
                                </button>

                                {(isServerMode || serverScriptsCount > 0) && (
                                    <button
                                        type="button"
                                        aria-current={activeFilterId === "server" ? "page" : undefined}
                                        onClick={() => selectFilter("server")}
                                        title="Synced to your account on the server"
                                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                            activeFilterId === "server"
                                                ? "bg-[#27292c] text-emerald-400"
                                                : "text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c]"
                                        }`}
                                    >
                                        <div className="flex items-center gap-2.5">
                                            <Server
                                                className={`w-4 h-4 ${activeFilterId === "server" ? "text-emerald-400" : "text-zinc-400"}`}
                                            />
                                            <span>Server Space</span>
                                        </div>
                                        <span className="text-[10px] font-mono text-zinc-500">{serverScriptsCount}</span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    aria-current={activeFilterId === "personal" ? "page" : undefined}
                                    onClick={() => selectFilter("personal")}
                                    title="Stored only on this device unless pushed to server"
                                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                        activeFilterId === "personal"
                                            ? "bg-[#27292c] text-[#60a5fa]"
                                            : "text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c]"
                                    }`}
                                >
                                    <div className="flex items-center gap-2.5">
                                        <Lock
                                            className={`w-4 h-4 ${activeFilterId === "personal" ? "text-[#60a5fa]" : "text-zinc-400"}`}
                                        />
                                        <span>Local Only</span>
                                    </div>
                                    <span className="text-[10px] font-mono text-zinc-500">{localScriptsCount}</span>
                                </button>

                                <div
                                    onDragOver={(e) => handleShelfDragOver(e, null)}
                                    onDragLeave={(e) => {
                                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                            setDragOverShelfId(null);
                                        }
                                    }}
                                    onDrop={(e) => handleDropOnShelfContainer(e, null)}
                                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors group ${
                                        activeFilterId === "unfiled"
                                            ? "bg-[#27292c] text-white"
                                            : dragOverShelfId === "unfiled"
                                              ? "bg-[#4c8aec]/20 text-white ring-1 ring-[#4c8aec]"
                                              : "text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c]"
                                    }`}
                                >
                                    <button
                                        type="button"
                                        aria-current={activeFilterId === "unfiled" ? "page" : undefined}
                                        onClick={() => selectFilter("unfiled")}
                                        className="flex items-center gap-2.5 flex-1 text-left min-h-6"
                                    >
                                        <FileText className="w-4 h-4 text-zinc-400" />
                                        <span>Unfiled</span>
                                    </button>
                                    <button
                                        type="button"
                                        aria-label="New screenplay"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setTargetShelfIdForCreate("");
                                            setIsCreateOpen(true);
                                        }}
                                        className="p-1 rounded transition-colors text-zinc-400 hover:text-white hover:bg-[#33353a]"
                                        title="New Screenplay"
                                    >
                                        <Plus className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </nav>

                            <div className="h-px bg-[#33353a] my-2" />

                            {/* Custom Shelves List in Sidebar with Drop Targets */}
                            <div>
                                <div className="flex items-center justify-between px-2.5 mb-2 text-xs text-zinc-400">
                                    <span className="font-semibold uppercase tracking-wider text-zinc-400">Shelves</span>
                                    <button
                                        type="button"
                                        aria-label="Create shelf"
                                        onClick={() => setIsCreateShelfOpen(true)}
                                        className="p-1 rounded transition-colors hover:bg-[#27292c] hover:text-white text-zinc-400"
                                        title="Create Shelf"
                                    >
                                        <Plus className="w-4 h-4" />
                                    </button>
                                </div>

                                <div className="space-y-1">
                                    {shelves.map((shelf) => {
                                        const isDropHover = dragOverShelfId === shelf.id;

                                        return (
                                            <div
                                                key={shelf.id}
                                                onDragOver={(e) => handleShelfDragOver(e, shelf.id)}
                                                onDragLeave={(e) => {
                                                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                                        setDragOverShelfId(null);
                                                    }
                                                }}
                                                onDrop={(e) => handleDropOnShelfContainer(e, shelf.id)}
                                                className={`w-full group flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                                                    activeFilterId === shelf.id
                                                        ? "bg-[#27292c] text-white"
                                                        : isDropHover
                                                          ? "bg-[#4c8aec]/20 text-white ring-1 ring-[#4c8aec]"
                                                          : "text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c]"
                                                }`}
                                            >
                                                <button
                                                    type="button"
                                                    aria-current={activeFilterId === shelf.id ? "page" : undefined}
                                                    onClick={() => selectFilter(shelf.id)}
                                                    className="flex items-center gap-2.5 min-w-0 flex-1 mr-2 min-h-6 text-left"
                                                >
                                                    <Bookmark className="w-4 h-4 text-[#60a5fa] shrink-0" />
                                                    <span className="truncate">{shelf.name}</span>
                                                    <span className="sr-only">, {shelfCountMap[shelf.id] || 0} scripts</span>
                                                </button>

                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    <span
                                                        aria-hidden="true"
                                                        className="text-[11px] font-mono text-zinc-400 bg-[#212326] px-1.5 py-0.5 rounded border border-[#33353a]/60 group-hover:bg-[#1a1c1f] transition-colors pointer-events-none"
                                                    >
                                                        {shelfCountMap[shelf.id] || 0}
                                                    </span>

                                                    <div
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="flex md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 items-center gap-1 transition-opacity pointer-events-auto"
                                                    >
                                                        <button
                                                            type="button"
                                                            aria-label={`Rename shelf ${shelf.name}`}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setRenamingShelf(shelf);
                                                                setRenameShelfValue(shelf.name);
                                                            }}
                                                            className="inline-flex size-6 items-center justify-center rounded text-zinc-400 hover:text-zinc-200"
                                                            title="Rename shelf"
                                                        >
                                                            <Edit2 className="w-3.5 h-3.5" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-label={`Delete shelf ${shelf.name}`}
                                                            onClick={(e) => void handleDeleteShelf(shelf, e)}
                                                            className="inline-flex size-6 items-center justify-center rounded text-zinc-400 hover:text-red-400"
                                                            title="Delete shelf"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {/* Quick Create Shelf button in sidebar footer */}
                        <div className="pt-3 border-t border-[#33353a]">
                            <button
                                type="button"
                                onClick={() => setIsCreateShelfOpen(true)}
                                className="w-full py-2 px-3.5 bg-[#212326] hover:bg-[#27292c] border border-[#33353a] text-zinc-300 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                            >
                                <FolderPlus className="w-4 h-4 text-[#60a5fa]" />
                                <span>New Shelf</span>
                            </button>
                        </div>
                    </aside>
                )}

                {/* Center Main Stage */}
                <main id="main" tabIndex={-1} className="flex-1 bg-[#1a1c1f] overflow-y-auto px-3.5 py-4 space-y-5 outline-none sm:px-8 sm:py-6 sm:space-y-6">
                    <div className="max-w-5xl w-full mx-auto space-y-5 sm:space-y-6">
                        {/* Header Row: Title & Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div>
                                <h1 className="text-lg sm:text-xl font-bold text-zinc-100 tracking-tight">Dashboard</h1>
                            </div>

                            <div className="flex items-center gap-2 sm:gap-3">
                                <button
                                    type="button"
                                    onClick={() => setIsCreateShelfOpen(true)}
                                    className="wd-press px-3 py-1.5 bg-[#15161a] hover:bg-[#1e2027] border border-[#24262d] text-zinc-200 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                                >
                                    <FolderPlus className="w-3.5 h-3.5 text-zinc-300" />
                                    <span>New Shelf</span>
                                </button>

                                <div className="flex items-center gap-0.5 text-zinc-400 bg-[#15161a] p-0.5 rounded-lg border border-[#24262d]">
                                    <button
                                        type="button"
                                        aria-label="List view"
                                        aria-pressed={!isGridView}
                                        onClick={() => setIsGridView(false)}
                                        className={`wd-press p-1.5 rounded-md cursor-pointer ${
                                            !isGridView ? "text-[#09090b] bg-[#f4f4f5]" : "hover:text-zinc-100"
                                        }`}
                                        title="List View"
                                    >
                                        <List className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                        type="button"
                                        aria-label="Grid view"
                                        aria-pressed={isGridView}
                                        onClick={() => setIsGridView(true)}
                                        className={`wd-press p-1.5 rounded-md cursor-pointer ${
                                            isGridView ? "text-[#09090b] bg-[#f4f4f5]" : "hover:text-zinc-100"
                                        }`}
                                        title="Grid View"
                                    >
                                        <LayoutGrid className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Search */}
                        <div
                            role="search"
                            className="w-full flex items-center gap-3 px-4 py-2 bg-[#15161a] border border-[#24262d] rounded-lg focus-within:border-[#4c8aec] focus-within:ring-1 focus-within:ring-[#4c8aec]/50 transition-all"
                        >
                            <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                            <input
                                type="search"
                                aria-label="Search scripts"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full bg-transparent text-sm text-zinc-100 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4c8aec]"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    aria-label="Clear search"
                                    onClick={() => setSearchQuery("")}
                                    className="inline-flex size-6 items-center justify-center text-zinc-400 hover:text-zinc-200 rounded-full"
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            )}
                        </div>

                        {scripts.length === 0 && shelves.length === 0 ? (
                            <div className="py-20 flex flex-col items-center justify-center text-center border border-dashed border-[#33353a] rounded-2xl bg-[#212326]/40 p-6 sm:p-8 space-y-4">
                                <div className="w-12 h-12 rounded-xl bg-[#212326] border border-[#33353a] flex items-center justify-center text-zinc-400">
                                    <FileText className="w-6 h-6 text-[#60a5fa]" />
                                </div>
                                <div className="space-y-1">
                                    <h3 className="text-base font-semibold text-zinc-200">No screenplays yet</h3>
                                    <p className="text-xs text-zinc-400 max-w-sm">
                                        {isServerMode
                                            ? "Create a screenplay in your Server Space or keep a draft strictly on this device."
                                            : "Create a screenplay or shelf on this device, or connect to a server in Mode & Sync."}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                                    <button
                                        onClick={() => {
                                            setTargetShelfIdForCreate("");
                                            setIsCreateOpen(true);
                                        }}
                                        className="px-4 py-2 bg-[#2f6fd6] hover:bg-[#2a68d0] text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 shadow-xs"
                                    >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Create Screenplay</span>
                                    </button>
                                    <button
                                        onClick={() => setIsCreateShelfOpen(true)}
                                        className="px-4 py-2 bg-[#212326] hover:bg-[#27292c] border border-[#33353a] text-zinc-300 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2"
                                    >
                                        <FolderPlus className="w-3.5 h-3.5 text-[#60a5fa]" />
                                        <span>New Shelf</span>
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <>
                                {/* Recently Edited Section */}
                                {!searchQuery.trim() && recentlyEditedScripts.length > 0 && (
                                    <section className="space-y-3">
                                        <h2 className="text-sm font-semibold text-zinc-200">Recently edited</h2>
                                        <ul className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5">
                                            {recentlyEditedScripts.map((script) => {
                                                const isDragging = draggedScriptId === script.id;

                                                return (
                                                    <li
                                                        key={`recent-${script.id}`}
                                                        draggable
                                                        onDragStart={(e) => handleDragStart(e, script.id)}
                                                        onDragEnd={handleDragEnd}
                                                        className={`wd-card group p-4 bg-[#15161a] hover:bg-[#191b21] border rounded-xl select-none cursor-grab active:cursor-grabbing flex flex-col justify-between h-40 relative has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-[#4c8aec] ${
                                                            isDragging
                                                                ? "opacity-30 border-dashed border-[#4c8aec] scale-[0.98]"
                                                                : "border-[#24262d] hover:border-[#3e424f]"
                                                        }`}
                                                    >
                                                        <div className="space-y-2.5">
                                                            <div className="flex items-start justify-between gap-2 pointer-events-none">
                                                                <div className="flex flex-col gap-1 w-9 p-1.5 rounded-md bg-[#0f1012] border border-[#24262d]" aria-hidden="true">
                                                                    <span className="h-[2px] w-full bg-zinc-400/70" />
                                                                    <span className="h-[2px] w-4/5 bg-zinc-600/70" />
                                                                    <span className="h-[2px] w-3/5 self-center bg-zinc-500/70" />
                                                                    <span className="h-[2px] w-4/5 bg-zinc-600/50" />
                                                                </div>
                                                                {script.shelfId && shelfMap.has(script.shelfId) && (
                                                                    <span className="text-[10px] font-mono text-zinc-400 bg-[#1e2027] px-2 py-0.5 rounded border border-[#2a2d36] truncate max-w-[110px]">
                                                                        <span className="sr-only">Shelf: </span>
                                                                        {shelfMap.get(script.shelfId)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <h3 className="text-sm font-semibold text-zinc-100 group-hover:text-white tracking-tight line-clamp-2 leading-snug">
                                                                {renderScriptLink(script, "")}
                                                            </h3>
                                                        </div>
                                                        <div className="text-[11px] font-mono text-zinc-500 pt-2.5 border-t border-[#22242b] flex items-center justify-between pointer-events-none">
                                                            <span>
                                                                <span className="sr-only">Edited </span>
                                                                {formatTimestamp(script.lastModified)}
                                                            </span>
                                                        </div>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </section>
                                )}

                                {/* Shelves Stacked One Under The Other with Drag & Drop */}
                                <div className="space-y-6 pt-1">
                                    {displayShelves.map((shelf) => {
                                        const shelfScripts = searchFilteredScripts.filter((s) => s.shelfId === shelf.id);
                                        const isShelfOver = dragOverShelfId === shelf.id;

                                        return (
                                            <section
                                                key={shelf.id}
                                                onDragOver={(e) => handleShelfDragOver(e, shelf.id)}
                                                onDragLeave={(e) => {
                                                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                                        setDragOverShelfId(null);
                                                    }
                                                }}
                                                onDrop={(e) => handleDropOnShelfContainer(e, shelf.id)}
                                                className={`bg-[#15161a] border rounded-xl p-4.5 space-y-3 transition-all ${
                                                    isShelfOver
                                                        ? "border-[#4c8aec] ring-2 ring-[#4c8aec]/40 bg-[#4c8aec]/5"
                                                        : "border-[#24262d] hover:border-[#343844]"
                                                }`}
                                            >
                                                {/* Shelf Header */}
                                                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#22242b]">
                                                    <div className="flex items-center gap-3 min-w-0">
                                                        <Bookmark className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                                                        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-200 truncate">
                                                            {shelf.name}
                                                        </h2>
                                                        {shelfScripts.length > 0 && (
                                                            <span className="text-[11px] font-mono text-zinc-400 px-2 py-0.5 rounded bg-[#1e2027] border border-[#2a2d36]">
                                                                {shelfScripts.length}
                                                                <span className="sr-only"> screenplays</span>
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div className="flex items-center gap-2.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => openCreateForShelf(shelf.id)}
                                                            aria-label={`Add script to ${shelf.name}`}
                                                            className="text-xs text-[#60a5fa] hover:text-white min-h-6 px-2.5 py-1 rounded-lg hover:bg-[#27292c] transition-colors flex items-center gap-1.5 font-medium"
                                                            title="Add script to this shelf"
                                                        >
                                                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                                            <span className="max-sm:sr-only">Add Script</span>
                                                        </button>

                                                        <DashboardMenu
                                                            label={`Actions for shelf ${shelf.name}`}
                                                            open={shelfMenuOpenId === shelf.id}
                                                            onOpenChange={(open) => {
                                                                setShelfMenuOpenId(open ? shelf.id : null);
                                                                if (open) {
                                                                    setMenuOpenId(null);
                                                                    setIsProfileMenuOpen(false);
                                                                }
                                                            }}
                                                            menuClassName="w-36"
                                                        >
                                                            <DashboardMenuItem
                                                                icon={Edit2}
                                                                onSelect={() => {
                                                                    setRenamingShelf(shelf);
                                                                    setRenameShelfValue(shelf.name);
                                                                    setShelfMenuOpenId(null);
                                                                }}
                                                            >
                                                                Rename
                                                            </DashboardMenuItem>
                                                            <DashboardMenuItem
                                                                icon={Trash2}
                                                                destructive
                                                                onSelect={() => void handleDeleteShelf(shelf)}
                                                            >
                                                                Delete
                                                            </DashboardMenuItem>
                                                        </DashboardMenu>
                                                    </div>
                                                </div>

                                                {/* Shelf Content */}
                                                {shelfScripts.length === 0 ? (
                                                    <div
                                                        onDragOver={(e) => handleShelfDragOver(e, shelf.id)}
                                                        onDrop={(e) => handleDropOnShelfContainer(e, shelf.id)}
                                                        className={`h-11 rounded-lg border border-dashed flex items-center justify-center transition-colors ${
                                                            isShelfOver
                                                                ? "border-[#4c8aec] bg-[#4c8aec]/10 text-[#60a5fa]"
                                                                : "border-[#33353a] text-zinc-400"
                                                        }`}
                                                    >
                                                        <span className="text-xs pointer-events-none">
                                                            {isShelfOver
                                                                ? "Drop to add to shelf"
                                                                : "Drop screenplays here, or use Move to Shelf in a screenplay's actions menu"}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <ul
                                                        aria-label={`${shelf.name} screenplays`}
                                                        className={
                                                            isGridView
                                                                ? "grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5"
                                                                : "space-y-1"
                                                        }
                                                    >
                                                        {shelfScripts.map((script, index) =>
                                                            renderScriptItem(script, shelf.id, shelfScripts, index)
                                                        )}
                                                    </ul>
                                                )}
                                            </section>
                                        );
                                    })}

                                    {/* Unfiled Shelf */}
                                    {(activeFilterId === "all" ||
                                        activeFilterId === "unfiled" ||
                                        activeFilterId === "personal" ||
                                        activeFilterId === "server") &&
                                        (unfiledScripts.length > 0 || draggedScriptId !== null) && (
                                            <section
                                                onDragOver={(e) => handleShelfDragOver(e, null)}
                                                onDragLeave={(e) => {
                                                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                                        setDragOverShelfId(null);
                                                    }
                                                }}
                                                onDrop={(e) => handleDropOnShelfContainer(e, null)}
                                                className={`bg-[#15161a] border rounded-xl p-4.5 space-y-3 transition-all ${
                                                    dragOverShelfId === "unfiled"
                                                        ? "border-[#4c8aec] ring-2 ring-[#4c8aec]/40 bg-[#4c8aec]/5"
                                                        : "border-[#24262d] hover:border-[#343844]"
                                                }`}
                                            >
                                                <div className="flex items-center justify-between pb-2.5 border-b border-[#22242b]">
                                                    <div className="flex items-center gap-3">
                                                        <FileText className="w-4 h-4 text-zinc-400" aria-hidden="true" />
                                                        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300">
                                                            Unfiled
                                                        </h2>
                                                        {unfiledScripts.length > 0 && (
                                                            <span className="text-[11px] font-mono text-zinc-400 px-2 py-0.5 rounded bg-[#1e2027] border border-[#2a2d36]">
                                                                {unfiledScripts.length}
                                                                <span className="sr-only"> screenplays</span>
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Unfiled Content: Empty Drop Zone, Grid View, or List View */}
                                                {unfiledScripts.length === 0 ? (
                                                    <div
                                                        onDragOver={(e) => handleShelfDragOver(e, null)}
                                                        onDrop={(e) => handleDropOnShelfContainer(e, null)}
                                                        className={`h-11 rounded-lg border border-dashed flex items-center justify-center transition-colors ${
                                                            dragOverShelfId === "unfiled"
                                                                ? "border-[#4c8aec] bg-[#4c8aec]/10 text-[#60a5fa]"
                                                                : "border-[#33353a] text-zinc-400"
                                                        }`}
                                                    >
                                                        <span className="text-xs pointer-events-none">
                                                            {dragOverShelfId === "unfiled"
                                                                ? "Drop to unfile screenplay"
                                                                : "Drop screenplays here to unfile"}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <ul
                                                        aria-label={"Unfiled screenplays"}
                                                        className={
                                                            isGridView
                                                                ? "grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5"
                                                                : "space-y-1"
                                                        }
                                                    >
                                                        {unfiledScripts.map((script, index) =>
                                                            renderScriptItem(script, null, unfiledScripts, index)
                                                        )}
                                                    </ul>
                                                )}
                                            </section>
                                        )}

                                    {/* Empty filter fallbacks */}
                                    {activeFilterId === "unfiled" && unfiledScripts.length === 0 && !draggedScriptId && (
                                        <div className="py-16 text-center text-xs text-zinc-400 border border-dashed border-[#33353a] rounded-xl bg-[#212326]/40">
                                            No unfiled screenplays found.
                                        </div>
                                    )}
                                    {activeFilterId === "personal" && searchFilteredScripts.length === 0 && !searchQuery.trim() && (
                                        <div className="py-16 text-center text-xs text-zinc-400 border border-dashed border-[#33353a] rounded-xl bg-[#212326]/40">
                                            No device-only screenplays yet.
                                        </div>
                                    )}
                                    {activeFilterId === "server" && searchFilteredScripts.length === 0 && !searchQuery.trim() && (
                                        <div className="py-16 text-center text-xs text-zinc-400 border border-dashed border-[#33353a] rounded-xl bg-[#212326]/40">
                                            No scripts in your Server Space yet.
                                        </div>
                                    )}

                                    {/* Search empty fallback */}
                                    {searchQuery.trim() && searchFilteredScripts.length === 0 && (
                                        <div className="py-12 text-center text-xs text-zinc-400">
                                            No screenplays matching &quot;{searchQuery}&quot; found.
                                        </div>
                                    )}

                                    {/* Add New Shelf Button at the bottom */}
                                    {activeFilterId === "all" && (
                                        <button
                                            onClick={() => setIsCreateShelfOpen(true)}
                                            className="w-full py-3.5 border border-dashed border-[#33353a] hover:border-[#4c8aec]/60 hover:bg-[#212326] rounded-xl text-xs text-zinc-400 hover:text-white transition-all flex items-center justify-center gap-2"
                                        >
                                            <Plus className="w-4 h-4 text-[#60a5fa]" />
                                            <span>Create New Shelf</span>
                                        </button>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </main>
            </div>

            {/* Modal: Create Screenplay */}
            <Dialog
                open={isCreateOpen}
                onClose={() => setIsCreateOpen(false)}
                labelledBy="dashboard-create-script-title"
                overlayClassName="bg-black/70 backdrop-blur-xs"
                className="sm:w-[420px] bg-[#15161a] border border-[#2a2d36] rounded-xl shadow-2xl p-6 space-y-5"
            >
                <div className="flex items-center justify-between">
                    <h2 id="dashboard-create-script-title" className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                        New Screenplay
                    </h2>
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setIsCreateOpen(false)}
                        className="text-zinc-400 hover:text-zinc-300 rounded-lg p-1"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <form onSubmit={handleCreateScript} className="space-y-4">
                    <div>
                        <label htmlFor="dashboard-new-title" className="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                            Title
                        </label>
                        <input
                            id="dashboard-new-title"
                            required
                            type="text"
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            autoFocus
                            className="w-full px-3.5 py-2.5 bg-[#27292c] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4c8aec] focus:border-[#4c8aec]"
                        />
                    </div>

                    <div>
                        <label htmlFor="dashboard-new-shelf" className="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                            Shelf
                        </label>
                        <div className="relative">
                            <select
                                id="dashboard-new-shelf"
                                value={targetShelfIdForCreate}
                                onChange={(e) => setTargetShelfIdForCreate(e.target.value)}
                                className="w-full appearance-none pl-3.5 pr-9 py-2.5 bg-[#27292c] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4c8aec] focus:border-[#4c8aec] cursor-pointer"
                            >
                                <option value="" className="bg-[#212326] text-zinc-100">
                                    Unfiled (No shelf)
                                </option>
                                {shelves.map((s) => (
                                    <option key={s.id} value={s.id} className="bg-[#212326] text-zinc-100">
                                        {s.name}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown className="w-4 h-4 text-zinc-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                        </div>
                    </div>

                    <div>
                        <div className="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">Storage Location</div>
                        <div className="grid grid-cols-2 gap-1.5 bg-[#16171a] p-1 rounded-lg border border-[#33353a]">
                            <button
                                type="button"
                                onClick={() => setNewScope("local")}
                                className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium transition-colors ${
                                    newScope === "local" ? "bg-[#27292c] text-[#60a5fa]" : "text-zinc-400 hover:text-zinc-200"
                                }`}
                            >
                                <Lock className="w-3 h-3" />
                                Local Only
                            </button>
                            <button
                                type="button"
                                disabled={!isServerMode}
                                onClick={() => setNewScope("server")}
                                className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                                    newScope === "server" ? "bg-[#27292c] text-emerald-400" : "text-zinc-400 hover:text-zinc-200"
                                }`}
                            >
                                <Server className="w-3 h-3" />
                                Server Space
                            </button>
                        </div>
                        <p className="text-[11px] text-zinc-500 mt-1.5">
                            {newScope === "server" && isServerMode
                                ? "Stored in your account Server Space with offline caching and background sync."
                                : isServerMode
                                  ? "Kept only on this device. You can move or upload a copy to Server Space later."
                                  : "Kept only on this device. Connect to Server Mode in settings to sync scripts across devices."}
                        </p>
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            onClick={() => setIsCreateOpen(false)}
                            className="px-3.5 py-2 text-xs text-zinc-400 hover:text-zinc-200 rounded-lg"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="px-4 py-2 bg-[#2f6fd6] hover:bg-[#2a68d0] text-white rounded-lg text-xs font-semibold transition-colors"
                        >
                            Create
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* Modal: Create Shelf */}
            <Dialog
                open={isCreateShelfOpen}
                onClose={() => setIsCreateShelfOpen(false)}
                labelledBy="dashboard-create-shelf-title"
                overlayClassName="bg-black/70 backdrop-blur-xs"
                className="sm:w-96 bg-[#15161a] border border-[#2a2d36] rounded-xl shadow-2xl p-6 space-y-5"
            >
                <div className="flex items-center justify-between">
                    <h2 id="dashboard-create-shelf-title" className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                        Create Shelf
                    </h2>
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setIsCreateShelfOpen(false)}
                        className="text-zinc-400 hover:text-zinc-300 rounded-lg p-1"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <form onSubmit={handleCreateShelf} className="space-y-4">
                    <div>
                        <label htmlFor="dashboard-new-shelf-name" className="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                            Shelf Name
                        </label>
                        <input
                            id="dashboard-new-shelf-name"
                            required
                            type="text"
                            value={newShelfName}
                            onChange={(e) => setNewShelfName(e.target.value)}
                            autoFocus
                            className="w-full px-3.5 py-2.5 bg-[#27292c] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4c8aec] focus:border-[#4c8aec]"
                        />
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            onClick={() => setIsCreateShelfOpen(false)}
                            className="px-3.5 py-2 text-xs text-zinc-400 hover:text-zinc-200 rounded-lg"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="px-4 py-2 bg-[#2f6fd6] hover:bg-[#2a68d0] text-white rounded-lg text-xs font-semibold transition-colors"
                        >
                            Create Shelf
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* Modal: Rename Shelf */}
            <Dialog
                open={Boolean(renamingShelf)}
                onClose={() => setRenamingShelf(null)}
                labelledBy="dashboard-rename-shelf-title"
                overlayClassName="bg-black/70 backdrop-blur-xs"
                className="sm:w-96 bg-[#15161a] border border-[#2a2d36] rounded-xl shadow-2xl p-6 space-y-5"
            >
                <div className="flex items-center justify-between">
                    <h2 id="dashboard-rename-shelf-title" className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                        Rename Shelf
                    </h2>
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setRenamingShelf(null)}
                        className="text-zinc-400 hover:text-zinc-300 rounded-lg p-1"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <form onSubmit={handleSaveRenameShelf} className="space-y-4">
                    <div>
                        <label htmlFor="dashboard-rename-shelf" className="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                            Shelf Name
                        </label>
                        <input
                            id="dashboard-rename-shelf"
                            required
                            type="text"
                            value={renameShelfValue}
                            onChange={(e) => setRenameShelfValue(e.target.value)}
                            autoFocus
                            className="w-full px-3.5 py-2.5 bg-[#27292c] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4c8aec] focus:border-[#4c8aec]"
                        />
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            onClick={() => setRenamingShelf(null)}
                            className="px-3.5 py-2 text-xs text-zinc-400 hover:text-zinc-200 rounded-lg"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="px-4 py-2 bg-[#2f6fd6] hover:bg-[#2a68d0] text-white rounded-lg text-xs font-semibold transition-colors"
                        >
                            Save
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* Modal: Move Script to Shelf */}
            {movingScript && (
                <Dialog
                    open
                    onClose={() => setMovingScript(null)}
                    labelledBy="dashboard-move-script-title"
                    overlayClassName="bg-black/70 backdrop-blur-xs"
                    className="sm:w-[420px] bg-[#15161a] border border-[#2a2d36] rounded-xl shadow-2xl p-6 space-y-5"
                >
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 id="dashboard-move-script-title" className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                                Move to Shelf
                            </h2>
                            <p className="text-xs text-zinc-400 break-words mt-0.5">{movingScript.title}</p>
                        </div>
                        <button
                            type="button"
                            aria-label="Close"
                            onClick={() => setMovingScript(null)}
                            className="text-zinc-400 hover:text-zinc-300 rounded-lg p-1"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="space-y-1.5 max-h-64 overflow-y-auto">
                        <button
                            type="button"
                            aria-current={!movingScript.shelfId ? "true" : undefined}
                            onClick={() => handleMoveToShelf(null)}
                            className={`w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-xs transition-colors ${
                                !movingScript.shelfId
                                    ? "bg-[#4c8aec]/20 text-[#60a5fa] border border-[#4c8aec]/40"
                                    : "hover:bg-[#27292c] text-zinc-300"
                            }`}
                        >
                            <div className="flex items-center gap-2.5">
                                <FileText className="w-4 h-4 text-zinc-400" />
                                <span>Unfiled (Remove from shelf)</span>
                            </div>
                            {!movingScript.shelfId && <span className="text-[11px] font-bold">Active</span>}
                        </button>

                        {shelves.map((shelf) => (
                            <button
                                key={shelf.id}
                                type="button"
                                aria-current={movingScript.shelfId === shelf.id ? "true" : undefined}
                                onClick={() => handleMoveToShelf(shelf.id)}
                                className={`w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-xs transition-colors ${
                                    movingScript.shelfId === shelf.id
                                        ? "bg-[#4c8aec]/20 text-[#60a5fa] border border-[#4c8aec]/40"
                                        : "hover:bg-[#27292c] text-zinc-300"
                                }`}
                            >
                                <div className="flex items-center gap-2.5">
                                    <Bookmark className="w-4 h-4 text-[#60a5fa]" />
                                    <span>{shelf.name}</span>
                                </div>
                                {movingScript.shelfId === shelf.id && <span className="text-[11px] font-bold">Active</span>}
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center justify-end pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            onClick={() => setMovingScript(null)}
                            className="px-3.5 py-2 text-xs text-zinc-400 hover:text-zinc-200 rounded-lg"
                        >
                            Close
                        </button>
                    </div>
                </Dialog>
            )}

            {/* Modal: Rename Screenplay */}
            <Dialog
                open={Boolean(renamingScript)}
                onClose={() => setRenamingScript(null)}
                labelledBy="dashboard-rename-script-title"
                overlayClassName="bg-black/70 backdrop-blur-xs"
                className="sm:w-[420px] bg-[#15161a] border border-[#2a2d36] rounded-xl shadow-2xl p-6 space-y-5"
            >
                <div className="flex items-center justify-between">
                    <h2 id="dashboard-rename-script-title" className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                        Rename Screenplay
                    </h2>
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setRenamingScript(null)}
                        className="text-zinc-400 hover:text-zinc-300 rounded-lg p-1"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <form onSubmit={handleSaveRenameScript} className="space-y-4">
                    <div>
                        <label htmlFor="dashboard-rename-script" className="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                            Title
                        </label>
                        <input
                            id="dashboard-rename-script"
                            required
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            autoFocus
                            className="w-full px-3.5 py-2.5 bg-[#27292c] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4c8aec] focus:border-[#4c8aec]"
                        />
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            onClick={() => setRenamingScript(null)}
                            className="px-3.5 py-2 text-xs text-zinc-400 hover:text-zinc-200 rounded-lg"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="px-4 py-2 bg-[#2f6fd6] hover:bg-[#2a68d0] text-white rounded-lg text-xs font-semibold transition-colors"
                        >
                            Save
                        </button>
                    </div>
                </form>
            </Dialog>
            {confirmDialog}
            <BuildFooter
                syncLabel={
                    isServerMode
                        ? `${user?.username ?? "user"} @ ${auth.serverUrl}${syncStatus.pendingCount > 0 ? ` (${syncStatus.pendingCount} pending)` : ""}`
                        : "Local storage"
                }
            />
            <SyncModal
                open={isSyncOpen}
                onClose={() => setIsSyncOpen(false)}
                onSynced={() => void refreshData()}
                localCount={localScriptsCount}
            />
        </div>
    );
}

interface DashboardMenuProps {
    readonly label: string;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly menuClassName?: string;
    readonly children: ReactNode;
}

// "more actions" button with a keyboard operable dropdown menu (arrow keys, home/end, type-ahead, escape returns focus)
function DashboardMenu({ label, open, onOpenChange, menuClassName = "w-44", children }: DashboardMenuProps) {
    const menuId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    useMenuKeyboard(menuRef, open, { onClose: () => onOpenChange(false), triggerRef });

    return (
        <div onClick={(e) => e.stopPropagation()} className="relative">
            <button
                ref={triggerRef}
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? menuId : undefined}
                onClick={() => onOpenChange(!open)}
                onKeyDown={(e) => {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        onOpenChange(true);
                    }
                }}
                className="inline-flex size-7 items-center justify-center text-zinc-400 hover:text-zinc-200 hover:bg-[#27292c] rounded-lg transition-colors"
            >
                <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
            </button>
            {open && (
                <div
                    ref={menuRef}
                    id={menuId}
                    role="menu"
                    aria-label={label}
                    tabIndex={-1}
                    className={`absolute right-0 top-full mt-1 bg-[#212326] border border-[#33353a] rounded-xl shadow-2xl py-1 z-50 text-xs text-left max-w-[calc(100vw-2rem)] ${menuClassName}`}
                >
                    {children}
                </div>
            )}
        </div>
    );
}

interface DashboardMenuItemProps {
    readonly icon: LucideIcon;
    readonly href?: string;
    readonly destructive?: boolean;
    readonly onSelect?: () => void;
    readonly children: ReactNode;
}

function DashboardMenuItem({ icon: Icon, href, destructive = false, onSelect, children }: DashboardMenuItemProps) {
    const className = `w-full flex items-center gap-2 text-left px-3.5 py-2 min-h-8 hover:bg-[#27292c] focus-visible:bg-[#27292c] ${
        destructive ? "text-rose-400" : "text-zinc-200"
    }`;
    const content = (
        <>
            <Icon className={`w-3.5 h-3.5 ${destructive ? "text-rose-400" : "text-zinc-400"}`} aria-hidden="true" />
            <span>{children}</span>
        </>
    );
    if (href !== undefined) {
        return (
            <Link href={href} role="menuitem" tabIndex={-1} className={className}>
                {content}
            </Link>
        );
    }
    return (
        <button type="button" role="menuitem" tabIndex={-1} onClick={onSelect} className={className}>
            {content}
        </button>
    );
}
