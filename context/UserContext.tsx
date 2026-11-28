'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { getCurrentUser, getMyPermissions } from '@/app/actions/auth/auth';
import type { ModulePermissions, PermissionAction } from '@/lib/core/types';

interface User {
  name: string;
  username: string;
  email: string;
  avatar?: string;
}

interface UserContextType {
  user: User | null;
  isLoading: boolean;
  refreshUser: () => Promise<void>;
  initials: string;
  isSuperAdmin: boolean;
  isOperator: boolean;
  ownCompanyId: string;
  permissions: Record<string, ModulePermissions> | null;
  can: (module: string, action?: PermissionAction) => boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isOperator, setIsOperator] = useState(false);
  const [ownCompanyId, setOwnCompanyId] = useState('');
  const [permissions, setPermissions] = useState<Record<string, ModulePermissions> | null>(null);
  const pathname = usePathname();

  const fetchUser = useCallback(async () => {
    try {
      const [session, perms] = await Promise.all([getCurrentUser(), getMyPermissions()]);
      if (session) {
        setUser({
          name: session.name,
          username: session.username,
          email: session.email,
          avatar: session.avatar
        });
      } else {
        setUser(null);
      }
      if (perms.success) {
        setIsSuperAdmin(perms.data.isSuperAdmin);
        setIsOperator(perms.data.isOperator);
        setOwnCompanyId(perms.data.ownCompanyId);
        setPermissions(perms.data.permissions);
      } else {
        setIsSuperAdmin(false);
        setIsOperator(false);
        setOwnCompanyId('');
        setPermissions(null);
      }
    } catch (error) {
      console.error('Failed to fetch user:', error);
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Presentation helper for the sidebar and page guards. Optimistic
  // while the first load is in flight so the shell does not flicker;
  // after loading it fails closed. Real enforcement is server-side.
  const can = useCallback(
    (module: string, action: PermissionAction = 'view'): boolean => {
      if (isLoading) return true;
      if (isSuperAdmin) return true;
      return permissions?.[module]?.[action] === true;
    },
    [isLoading, isSuperAdmin, permissions],
  );

  useEffect(() => {
    fetchUser();
  }, [fetchUser, pathname]);

  const refreshUser = async () => {
    await fetchUser();
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map(n => n[0])
      .join('')
      .toUpperCase()
      .substring(0, 2) || 'U';
  };

  const initials = user ? getInitials(user.name) : '...';

  return (
    <UserContext.Provider value={{ user, isLoading, refreshUser, initials, isSuperAdmin, isOperator, ownCompanyId, permissions, can }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
}
