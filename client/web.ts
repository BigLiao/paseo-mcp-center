import { Platform } from "react-native";

// React Native Web forwards the View ref to its host element, but filters the
// HTML title prop. The platform tooltip also works inside Paseo's desktop view.
export function setHoverTitle(node: unknown, text: string): void {
  if (Platform.OS === "web" && node && typeof node === "object" &&
      "setAttribute" in node && typeof node.setAttribute === "function") {
    node.setAttribute("title", text);
  }
}
