import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

export async function getCurrentExpoPushToken() {
  if (Platform.OS === "web" || !Device.isDevice) return null;

  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return null;

  const projectId = Constants.expoConfig?.extra?.expoProjectId || Constants.easConfig?.projectId;
  if (!projectId) return null;

  const platform: "ios" | "android" = Platform.OS === "ios" ? "ios" : "android";
  return { token: (await Notifications.getExpoPushTokenAsync({ projectId })).data, deviceName: Device.deviceName ?? undefined, appVersion: Constants.expoConfig?.version, platform };
}
