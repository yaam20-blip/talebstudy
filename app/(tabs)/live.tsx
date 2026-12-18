import { LiveClassroomHub } from "@/components/live-classroom-hub";
import { ScreenContainer } from "@/components/screen-container";

export default function LiveClassroomScreen() {
  return (
    <ScreenContainer safeAreaClassName="bg-[#F4F8FD]" edges={["top", "left", "right"]}>
      <LiveClassroomHub />
    </ScreenContainer>
  );
}
