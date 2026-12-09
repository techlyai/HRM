'use client';

import { createContext, useContext } from 'react';

export interface Me {
	user: { id: string; name: string; email: string; role: 'SUPER_ADMIN' | 'ADMIN' };
	tenant: { id: string; name: string; slug: string; timezone: string; employeeCodePrefix: string };
	permissions: string[];
	isSuper: boolean;
	unreadNotifications: number;
}

export const AdminCtx = createContext<{ me: Me; can: (p: string) => boolean; base: string; refreshMe: () => void } | null>(null);

export function useAdmin() {
	const c = useContext(AdminCtx);
	if (!c) throw new Error('useAdmin outside admin layout');
	return c;
}
