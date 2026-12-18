import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

function canUseBrowserStorage() {
  return Platform.OS === "web" && typeof window !== "undefined" && "localStorage" in window;
}

export async function getStudyStorageItem(key: string) {
  if (canUseBrowserStorage()) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  return AsyncStorage.getItem(key);
}

export async function setStudyStorageItem(key: string, value: string) {
  if (canUseBrowserStorage()) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Private browsing or blocked storage should not prevent the app from working.
    }
    return;
  }

  await AsyncStorage.setItem(key, value);
}

export async function removeStudyStorageItem(key: string) {
  if (canUseBrowserStorage()) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore storage errors
    }
    return;
  }

  await AsyncStorage.removeItem(key);
}
