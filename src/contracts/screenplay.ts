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

export interface ScreenplayCollaboratorDto {
    id: string;
    screenplayId: string;
    userId: string;
    user?: UserSummaryDto;
    role: "editor" | "viewer";
    invitedBy: string;
    createdAt: string;
}

export interface AddScreenplayCollaboratorDto {
    userId: string;
    role?: "editor" | "viewer";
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

export type ScreenplayScope = "local" | "studio";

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
    userRole?: "owner" | "editor" | "viewer";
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
    userRole?: "owner" | "editor" | "viewer";
    collaborators?: ScreenplayCollaboratorDto[];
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
          occurredAt: string;
      };
