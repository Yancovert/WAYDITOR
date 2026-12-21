"use client";

export interface PendingInvite {
    id: string;
    scriptId?: string | null;
    scriptTitle?: string | null;
    invitedBy: string;
    role: "editor" | "viewer";
}

interface AcceptInviteModalProps {
    invite: PendingInvite;
    isOpen: boolean;
    onAccept: () => void;
    onDecline: () => void;
}

export function AcceptInviteModal(_props: AcceptInviteModalProps) {
    return null;
}
