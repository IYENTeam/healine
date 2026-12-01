import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";

type Props = { clientId: string; onCredential: (credential: string) => void };
type GoogleIdentity = {
  initialize(options: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select: boolean;
  }): void;
  renderButton(
    element: HTMLElement,
    options: { type: "standard"; theme: "outline" },
  ): void;
};

function googleIdentity() {
  return (
    window as Window & { google?: { accounts?: { id?: GoogleIdentity } } }
  ).google?.accounts?.id;
}

let loading: Promise<GoogleIdentity> | undefined;
function loadGoogleIdentity() {
  const available = googleIdentity();
  if (available) return Promise.resolve(available);
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    const timer = setTimeout(failed, 10_000);
    function failed() {
      clearTimeout(timer);
      script.remove();
      reject(new Error("Google Identity Services is unavailable"));
    }
    script.onerror = failed;
    script.onload = () => {
      const api = googleIdentity();
      if (!api) return failed();
      clearTimeout(timer);
      resolve(api);
    };
    document.head.append(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export function GoogleSignInButton({ clientId, onCredential }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const onCredentialRef = useRef(onCredential);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    onCredentialRef.current = onCredential;
  }, [onCredential]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let cancelled = false;
    void loadGoogleIdentity()
      .then((api) => {
        if (cancelled) return;
        api.initialize({
          client_id: clientId,
          auto_select: false,
          callback: ({ credential }) => {
            if (!cancelled && credential) onCredentialRef.current(credential);
          },
        });
        api.renderButton(element, { type: "standard", theme: "outline" });
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
      element.replaceChildren();
    };
  }, [clientId, attempt]);
  return (
    <div>
      <div ref={container} />
      {status === "loading" && (
        <Text accessibilityLiveRegion="polite">Google 로그인 준비 중…</Text>
      )}
      {status === "failed" && (
        <button
          onClick={() => {
            setStatus("loading");
            setAttempt(attempt + 1);
          }}
        >
          Google 로그인 다시 불러오기
        </button>
      )}
    </div>
  );
}
