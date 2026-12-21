"use client";

interface InviteUserModalProps {
    isOpen: boolean;
    onClose: () => void;
    scriptId?: string | null;
    scriptTitle?: string | null;
    availableScripts?: { id: string; title: string }[];
}

// collaboration invites are disabled in local desktop mode
export function InviteUserModal(_props: InviteUserModalProps) {
    return null;
}
