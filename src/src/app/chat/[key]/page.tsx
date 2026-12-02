import HostedChat from "./hosted-chat";

export const dynamic = "force-dynamic";

export default async function HostedChatPage({ params }: { params: Promise<{ key:string }> }) {
  const { key } = await params;
  if (!/^aw_live_[A-Za-z0-9_-]{35,80}$/.test(key)) {
    return <main className="hosted-chat-invalid"><h1>Chat link unavailable</h1><p>This support link is not valid.</p></main>;
  }
  return <HostedChat publicKey={key}/>;
}
