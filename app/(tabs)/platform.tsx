import { PlatformGovernanceCenter } from "@/components/platform-governance-center";
import { ScreenContainer } from "@/components/screen-container";

export default function PlatformGovernanceScreen() {
  return (
    <ScreenContainer safeAreaClassName="bg-[#F4F8FD]" edges={["top", "left", "right"]}>
      <PlatformGovernanceCenter />
    </ScreenContainer>
  );
}
