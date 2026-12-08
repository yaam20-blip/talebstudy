import { Component, type ErrorInfo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { captureClientException } from "@/lib/_core/observability";

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  message: string;
};

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "حدث خطأ غير متوقع." };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void captureClientException(error, {
      source: "react-error-boundary",
      extra: { componentStack: info.componentStack?.slice(0, 1000) },
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, message: "" });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <Text style={styles.title}>حدث خطأ غير متوقع</Text>
          <Text style={styles.description}>
            تم تسجيل المشكلة تلقائيًا لمراجعتها. يمكنك إعادة المحاولة للعودة إلى التطبيق.
          </Text>
          <Pressable
            onPress={this.handleReset}
            style={styles.button}
            accessibilityRole="button"
            accessibilityLabel="إعادة المحاولة"
          >
            <Text style={styles.buttonText}>إعادة المحاولة</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F8FBFF",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: "#D7E1EC",
  },
  title: {
    color: "#12233B",
    fontSize: 18,
    fontWeight: "900",
    textAlign: "right",
  },
  description: {
    color: "#4F6075",
    fontSize: 13,
    lineHeight: 21,
    marginTop: 8,
    textAlign: "right",
  },
  button: {
    backgroundColor: "#1D5FAF",
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
    marginTop: 18,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },
});
