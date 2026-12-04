import { fetch as nativeFetch } from "expo/fetch";
import { useContext, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  exchangeCodeAsync,
  ResponseType,
  useAuthRequest,
  fetchDiscoveryAsync,
  type DiscoveryDocument,
  TokenResponse,
} from "expo-auth-session";
import { randomUUID } from "expo-crypto";
import { openBrowserAsync } from "expo-web-browser";
import { Body, CardView, Theme, dark, light } from "./CardView";
import {
  askCoach,
  config,
  googleClientId,
  mediaOrigin,
  SessionRejected,
  stagingEndpoint,
  verifyStagingSession,
} from "./coach";
import { parseReply, type Block } from "./cards";
import { mediaLink, proseParts, safeHttps } from "./links";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { preview } from "./preview";

type Message = {
  id: string;
  role: "user" | "assistant" | "notice";
  blocks: Block[];
};
const redirectUri = "healine-coach://oauth";

export default function App() {
  const palette = useColorScheme() === "dark" ? dark : light;
  const [showPreview, setShowPreview] = useState(false);
  return (
    <SafeAreaProvider>
      <Theme.Provider value={palette}>
        <SafeAreaView
          style={[styles.page, { backgroundColor: palette.background }]}
        >
          <View style={[styles.header, { borderBottomColor: palette.line }]}>
            <Text
              accessibilityRole="header"
              style={[styles.logo, { color: palette.accent }]}
            >
              healine
            </Text>
            <Body tone="muted">PT 코칭 대화</Body>
          </View>
          {__DEV__ && showPreview ? (
            <View style={styles.page}>
              <Button
                title="미리보기 닫기"
                onPress={() => setShowPreview(false)}
              />
              <Transcript
                rows={[
                  {
                    id: "preview",
                    role: "assistant",
                    blocks: parseReply(preview),
                  },
                ]}
              />
            </View>
          ) : (
            <>
              {Platform.OS === "web" && stagingEndpoint && googleClientId ? (
                <StagingLogin
                  endpoint={stagingEndpoint}
                  clientId={googleClientId}
                />
              ) : Platform.OS !== "web" && config ? (
                <Login config={config} />
              ) : (
                <View style={styles.panel}>
                  <Body>코칭 서버와 로그인 설정이 필요해요.</Body>
                </View>
              )}
              {__DEV__ && (
                <Button
                  title="가상 데이터로 카드 미리보기"
                  onPress={() => setShowPreview(true)}
                />
              )}
            </>
          )}
        </SafeAreaView>
      </Theme.Provider>
    </SafeAreaProvider>
  );
}

type CoachConfig = NonNullable<typeof config>;

function Login({ config }: { config: CoachConfig }) {
  const colors = useContext(Theme);
  const [discovery, setDiscovery] = useState<DiscoveryDocument | null>(null);
  const [discoveryError, setDiscoveryError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void fetchDiscoveryAsync(config.issuer)
      .then((document) => {
        if (
          !safeHttps(document.authorizationEndpoint ?? "") ||
          !safeHttps(document.tokenEndpoint ?? "")
        ) {
          throw new Error("Invalid discovery endpoints");
        }
        if (!cancelled) setDiscovery(document);
      })
      .catch(() => {
        if (!cancelled) setDiscoveryError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [config.issuer, attempt]);
  const [request, , promptAsync] = useAuthRequest(
    {
      clientId: config.clientId,
      redirectUri,
      responseType: ResponseType.Code,
      scopes: ["openid", "profile", "email"],
      usePKCE: true,
    },
    discovery,
  );
  const [session, setSession] = useState<{
    bearer: string;
    token: TokenResponse;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signIn() {
    if (!request?.codeVerifier || !discovery || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await promptAsync();
      if (result.type === "success") {
        const session = await exchangeCodeAsync(
          {
            clientId: config.clientId,
            redirectUri,
            code: result.params.code,
            extraParams: { code_verifier: request.codeVerifier },
          },
          discovery,
        );
        // Provisional OIDC sign-in; staging identity integration is pending.
        if (!session.idToken) throw new Error("Missing ID token");
        setSession({ bearer: session.idToken, token: session });
      } else if (result.type === "error") throw new Error("Login refused");
    } catch {
      setError("로그인하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }
  if (session)
    return (
      <Chat
        endpoint={config.endpoint}
        session={session}
        onLogout={(expired) => {
          setSession(null);
          if (expired)
            setError(
              "로그인 세션이 만료되었거나 코치에 접근할 수 없어요. 다시 로그인해 주세요.",
            );
        }}
      />
    );
  return (
    <View style={styles.panel}>
      <Body>같은 코칭 계정으로 로그인해 기록을 이어가세요.</Body>
      {busy && (
        <ActivityIndicator
          color={colors.accent}
          accessibilityLabel="로그인 중"
        />
      )}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.text }}>
          {error}
        </Text>
      ) : null}
      {discoveryError && (
        <>
          <Body>로그인 서버에 연결하지 못했어요.</Body>
          <Button
            title="연결 다시 시도"
            onPress={() => {
              setDiscoveryError(false);
              setAttempt((value) => value + 1);
            }}
          />
        </>
      )}
      {!request && !discoveryError && (
        <Body tone="muted">
          로그인 연결을 준비하고 있어요. 계속 표시되면 연결 설정을 확인해
          주세요.
        </Body>
      )}
      <Button
        title="로그인"
        disabled={busy || !request}
        onPress={() => void signIn()}
      />
    </View>
  );
}

function StagingLogin({
  endpoint,
  clientId,
}: {
  endpoint: string;
  clientId: string;
}) {
  const colors = useContext(Theme);
  const [bearer, setBearer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function signIn(credential: string) {
    if (!credential || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    setBusy(true);
    setError("");
    try {
      await verifyStagingSession(endpoint, credential, controller.signal);
      setBearer(credential);
    } catch (error) {
      setError(
        error instanceof SessionRejected
          ? "이 Google 계정은 코칭에 접근할 수 없어요."
          : "로그인 서버에 연결하지 못했어요. 다시 시도해 주세요.",
      );
    } finally {
      clearTimeout(timer);
      active.current = null;
      setBusy(false);
    }
  }

  if (bearer)
    return (
      <Chat
        endpoint={endpoint}
        session={{ bearer }}
        onLogout={(expired) => {
          setBearer("");
          if (expired)
            setError(
              "로그인이 만료되었거나 코칭에 접근할 수 없어요. 다시 로그인해 주세요.",
            );
        }}
      />
    );

  return (
    <View style={styles.panel}>
      <Body>허용된 iyen.team Google 계정으로 로그인하세요.</Body>
      {busy ? (
        <ActivityIndicator
          color={colors.accent}
          accessibilityLabel="로그인 확인 중"
        />
      ) : (
        <GoogleSignInButton clientId={clientId} onCredential={signIn} />
      )}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.text }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function Chat({
  endpoint,
  session,
  onLogout,
}: {
  endpoint: string;
  session: { bearer: string; token?: TokenResponse };
  onLogout: (expired: boolean) => void;
}) {
  const colors = useContext(Theme);
  const [draft, setDraft] = useState("");
  const [rows, setRows] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const thread = useRef<string | null>(null);
  useEffect(
    () => () => {
      const pending = active.current;
      active.current = null;
      pending?.abort();
    },
    [],
  );

  async function send() {
    const input = draft.trim();
    if (!input || active.current) return;
    if (session.token && !TokenResponse.isTokenFresh(session.token, 30)) {
      onLogout(true);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 120_000);
    const id = randomUUID();
    setDraft("");
    setBusy(true);
    setRows((all) => [
      ...all,
      { id, role: "user", blocks: [{ kind: "text", text: input }] },
    ]);
    try {
      const reply = await askCoach({
        endpoint,
        token: session.bearer,
        input,
        threadId: thread.current,
        clientMessageId: id,
        signal: controller.signal,
        fetchTurn:
          Platform.OS === "web" ? fetch : (nativeFetch as typeof fetch),
        onThread: (id) => {
          thread.current = id;
        },
      });
      if (active.current !== controller) return;
      setRows((all) => [
        ...all,
        { id: `${id}-reply`, role: "assistant", blocks: parseReply(reply) },
      ]);
    } catch (error) {
      if (active.current !== controller) return;
      if (error instanceof SessionRejected) {
        active.current = null;
        onLogout(true);
        return;
      }
      setRows((all) => [
        ...all,
        {
          id: `${id}-error`,
          role: "notice",
          blocks: [
            {
              kind: "text",
              text: "응답을 끝까지 받지 못했어요. 기록이 저장됐는지 먼저 조회한 뒤 다시 요청해 주세요.",
            },
          ],
        },
      ]);
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.page}
    >
      <Button
        title="앱에서 로그아웃"
        onPress={() => {
          const pending = active.current;
          active.current = null;
          pending?.abort();
          onLogout(false);
        }}
      />
      <Transcript rows={rows} />
      {busy && (
        <View style={styles.pending}>
          <ActivityIndicator color={colors.accent} />
          <Body>코치가 답변을 준비하고 있어요.</Body>
        </View>
      )}
      <View style={[styles.composer, { borderTopColor: colors.line }]}>
        <TextInput
          accessibilityLabel="코치에게 메시지 보내기"
          style={[
            styles.input,
            {
              color: colors.text,
              backgroundColor: colors.surface,
              borderColor: colors.line,
            },
          ]}
          placeholder="코치에게 메시지 보내기"
          placeholderTextColor={colors.muted}
          multiline
          maxLength={3000}
          value={draft}
          onChangeText={setDraft}
        />
        <Button
          title="보내기"
          disabled={busy || !draft.trim()}
          onPress={() => void send()}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

function Transcript({ rows }: { rows: Message[] }) {
  const colors = useContext(Theme);
  const list = useRef<FlatList<Message>>(null);
  const atEnd = useRef(true);
  return (
    <FlatList
      ref={list}
      data={rows}
      keyExtractor={(item) => item.id}
      style={styles.page}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.transcript}
      onScroll={(e) => {
        const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
        atEnd.current =
          contentSize.height - (contentOffset.y + layoutMeasurement.height) <
          64;
      }}
      scrollEventThrottle={100}
      onContentSizeChange={() => {
        if (atEnd.current && rows.length > 1) list.current?.scrollToEnd();
      }}
      ListEmptyComponent={
        <Body tone="muted">
          오늘의 운동 계획이나 식사·수면 기록을 물어보세요.
        </Body>
      }
      renderItem={({ item }) => (
        <View style={styles.message}>
          <Body tone="accent">
            {item.role === "assistant"
              ? "코치"
              : item.role === "user"
                ? "나"
                : "안내"}
          </Body>
          <View
            style={[
              styles.message,
              item.role === "user" && {
                backgroundColor: colors.soft,
                padding: 10,
                borderRadius: 14,
              },
            ]}
          >
            {item.blocks.map((block, i) =>
              block.kind === "card" ? (
                <CardView key={i} card={block.card} />
              ) : (
                <MessageText
                  key={i}
                  text={block.text}
                  allowLinks={item.role === "assistant"}
                />
              ),
            )}
          </View>
        </View>
      )}
    />
  );
}

function MessageText({
  text,
  allowLinks,
}: {
  text: string;
  allowLinks: boolean;
}) {
  const colors = useContext(Theme);
  const [linkError, setLinkError] = useState(false);
  if (!allowLinks) return <Body>{text}</Body>;
  return (
    <View>
      <Body>
        {proseParts(text).map((part, i) => {
          const kind = mediaLink(part, mediaOrigin);
          if (!kind) return part;
          const ready = new URL(part).searchParams.get("ready") === "1";
          return (
            <Text
              key={i}
              accessibilityRole="link"
              style={{ color: colors.accent, textDecorationLine: "underline" }}
              onPress={() => {
                setLinkError(false);
                void openBrowserAsync(part).catch(() => setLinkError(true));
              }}
            >
              {ready
                ? "분석 열기"
                : kind === "meal"
                  ? "식사 사진 업로드 열기"
                  : "스쿼트 영상 업로드 열기"}
            </Text>
          );
        })}
      </Body>
      {linkError && (
        <Body tone="muted">링크를 열지 못했어요. 다시 눌러 보세요.</Body>
      )}
    </View>
  );
}

function Button({
  title,
  onPress,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const colors = useContext(Theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: colors.soft,
          opacity: disabled || pressed ? 0.55 : 1,
        },
      ]}
    >
      <Body tone="accent">{title}</Body>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 3,
    borderBottomWidth: 1,
  },
  logo: { fontSize: 26, fontWeight: "800", letterSpacing: -0.7 },
  panel: { flex: 1, padding: 18, gap: 12 },
  transcript: { padding: 14, gap: 17 },
  message: { gap: 9 },
  pending: {
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  composer: { padding: 10, borderTopWidth: 1, gap: 8 },
  input: {
    borderWidth: 1,
    minHeight: 44,
    maxHeight: 140,
    borderRadius: 14,
    padding: 10,
    fontSize: 16,
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    alignSelf: "flex-start",
  },
});
