/**
 * صيغة موحدة لمعرفة هل التطبيق في وضع المعاينة.
 * لا تعرض بيانات تجريبية إلا عند تعيين EXPO_PUBLIC_DEMO_MODE=true صراحةً.
 */
export const DEMO_MODE = process.env.EXPO_PUBLIC_DEMO_MODE === "true";
