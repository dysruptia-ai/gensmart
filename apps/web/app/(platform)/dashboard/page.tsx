import TodayScreen from '@/components/app/Today/TodayScreen';
import PartnerHomeRedirect from '@/components/app/Partners/PartnerHomeRedirect';

export default function DashboardHomePage() {
  return (
    <>
      <PartnerHomeRedirect />
      <TodayScreen />
    </>
  );
}
