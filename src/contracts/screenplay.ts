export interface UserSummaryDto {
    id: string;
    username: string;
    avatarUrl?: string | null;
}

export interface ScreenplayShelfDto {
    id: string;
    userId: string;
    name: string;
    createdAt: string;
}

export interface CreateScreenplayShelfDto {
    name: string;
}

export interface ScreenplayVersionDto {
    id: string;
    screenplayId: string;
    userId: string;
    user?: UserSummaryDto | null;
    name: string;
    content: Record<string, any> | any[];
    wordCount: number;
    sceneCount: number;
    createdAt: string;
}

export interface CreateScreenplayVersionDto {
    name: string;
    content: Record<string, any> | any[];
    wordCount?: number;
    sceneCount?: number;
}

export type ScreenplayScope = "local" | "server";

export function normalizeScreenplayScope(raw: unknown): ScreenplayScope {
    if (raw === "server" || raw === "studio") return "server";
    return "local";
}

export interface BeatCardDto {
    id: string;
    title: string;
    synopsis: string;
    sceneHeading?: string;
}

export interface BeatColumnDto {
    id: string;
    title: string;
    cards: BeatCardDto[];
}

export interface ScreenplaySummaryDto {
    id: string;
    ownerId: string;
    owner?: UserSummaryDto;
    title: string;
    shelfId: string | null;
    category: string | null;
    scope?: ScreenplayScope;
    wordCount: number;
    sceneCount: number;
    createdAt: string;
    updatedAt: string;
}

export interface ScreenplayDto {
    id: string;
    ownerId: string;
    owner?: UserSummaryDto;
    title: string;
    content: Record<string, any> | any[];
    titlePage: Record<string, any> | null;
    beatBoard?: BeatColumnDto[] | null;
    shelfId: string | null;
    category: string | null;
    scope?: ScreenplayScope;
    wordCount: number;
    sceneCount: number;
    createdAt: string;
    updatedAt: string;
}

export interface CreateScreenplayDto {
    title?: string;
    content?: Record<string, any> | any[];
    titlePage?: Record<string, any> | null;
    beatBoard?: BeatColumnDto[] | null;
    shelfId?: string | null;
    category?: string | null;
    scope?: ScreenplayScope;
    wordCount?: number;
    sceneCount?: number;
}

export interface UpdateScreenplayDto {
    title?: string;
    content?: Record<string, any> | any[];
    titlePage?: Record<string, any> | null;
    beatBoard?: BeatColumnDto[] | null;
    shelfId?: string | null;
    category?: string | null;
    scope?: ScreenplayScope;
    wordCount?: number;
    sceneCount?: number;
}

export type ScreenplayEventDto =
    | {
          type: "script.updated";
          scriptId: string;
          userId: string;
          source?: "local" | "remote";
          updatedAt: string;
          title?: string;
          content?: Record<string, any> | any[];
          titlePage?: Record<string, any> | null;
          wordCount?: number;
          sceneCount?: number;
      }
    | {
          type: "script.version_created";
          scriptId: string;
          versionId: string;
          name: string;
          userId: string;
          source?: "local" | "remote";
          occurredAt: string;
      };
