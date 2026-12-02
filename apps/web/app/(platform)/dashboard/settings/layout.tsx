import SettingsShell from '@/components/app/Settings/SettingsShell';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <SettingsShell>{children}</SettingsShell>;
}
