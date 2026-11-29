// Local mock fixture renderer. Integer arguments come from the preview controls.
// The fixture is always simulated data: profile 6 is a layout fixture that shows
// the LIVE footer wording but is labelled as a fixture in the review sheet.
#include "Dashboard.h"
#include <array>
#include <cstdio>
#include <cstdlib>
using namespace buddy;

namespace {

// Multi-session fixture. Every row is simulated data (the footer keeps MOCK):
// these variants exist to review the SESSIONS screen and the Buddy indicator,
// never to stand in for a live bridge.
void addRow(SessionBoard& board, const char* alias, const char* model, BuddyState status,
            uint32_t input, uint32_t output, bool disconnected = false,
            bool tokensKnown = true) {
  if (board.count >= kSessionWindowMax) return;
  SessionRow& row = board.rows[board.count++];
  snprintf(row.alias, sizeof(row.alias), "%s", alias);
  snprintf(row.model, sizeof(row.model), "%s", model);
  row.status = status;
  row.inputKnown = tokensKnown;
  row.outputKnown = tokensKnown;
  row.input = input;
  row.output = output;
  row.disconnected = disconnected;
}

void fillSessions(StateManager& d, int variant) {
  SessionBoard board;
  board.known = true;
  board.clients = 2;
  switch (variant) {
    case 0:
      // No session at all: the screen must render a complete empty state.
      board.total = 0;
      board.active = 0;
      board.focus = -1;
      break;
    case 1:
      board.total = 1;
      board.active = 1;
      board.focus = 0;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      board.totalKnown = true;
      board.totalTokens = 12500;
      break;
    case 2:
      board.total = 2;
      board.active = 2;
      board.focus = 0;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      addRow(board, "S02", "LFM 2.5", BuddyState::Generating, 45000, 0);
      board.totalKnown = true;
      board.totalTokens = 57500;
      break;
    case 4:
      board.total = 5;
      board.active = 3;
      board.focus = 1;
      addRow(board, "S02", "LFM 2.5", BuddyState::Generating, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::Working, 8200, 0);
      addRow(board, "S04", "Atlas", BuddyState::Idle, 4100, 0);
      addRow(board, "S05", "DeepSeek", BuddyState::Idle, 2000, 0);
      board.totalKnown = true;
      board.totalTokens = 120000;
      break;
    case 5:
      board.total = 10;
      board.active = 4;
      board.focus = 1;
      addRow(board, "S05", "Qwen", BuddyState::Idle, 8200, 0);
      addRow(board, "S06", "DeepSeek", BuddyState::Working, 12500, 0);
      addRow(board, "S07", "LFM 2.5", BuddyState::Generating, 45000, 0);
      addRow(board, "S08", "Atlas", BuddyState::Idle, 4100, 0);
      board.totalKnown = true;
      board.totalPartial = true;
      board.totalTokens = 214000;
      break;
    case 6:
      board.total = 3;
      board.active = 2;
      board.focus = 1;
      board.manual = 1;
      board.manualMode = true;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      addRow(board, "S02", "LFM 2.5", BuddyState::Generating, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::Idle, 8200, 0);
      board.totalKnown = true;
      board.totalTokens = 65700;
      break;
    case 7:
      board.total = 3;
      board.active = 3;
      board.focus = 1;
      board.manual = 0;
      board.manualMode = true;
      board.overrideFocus = true;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      addRow(board, "S02", "LFM 2.5", BuddyState::PermissionRequired, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::Idle, 8200, 0);
      board.totalKnown = true;
      board.totalTokens = 65700;
      break;
    case 8:
      board.total = 3;
      board.active = 1;
      board.focus = 1;
      addRow(board, "S01", "DeepSeek", BuddyState::Offline, 12500, 0, true);
      addRow(board, "S02", "LFM 2.5", BuddyState::Working, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::Idle, 8200, 0);
      board.totalKnown = true;
      board.totalPartial = true;
      board.totalTokens = 65700;
      break;
    case 9:
      board.total = 3;
      board.active = 3;
      board.focus = 2;
      board.manual = 0;
      board.manualMode = true;
      board.overrideFocus = true;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      addRow(board, "S02", "LFM 2.5", BuddyState::Idle, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::UserInputRequired, 8200, 0);
      board.totalKnown = true;
      board.totalTokens = 65700;
      break;
    case 10:
      board.total = 3;
      board.active = 2;
      board.focus = 0;
      addRow(board, "S01", "WWWWWWWWWWWWWWWWWWWW", BuddyState::Working, 12500, 0);
      addRow(board, "S02", "Qwen3-Coder-480B-A35", BuddyState::Generating, 45000, 0);
      addRow(board, "S03", "Atlas", BuddyState::Idle, 8200, 0);
      board.totalKnown = true;
      board.totalTokens = 65700;
      break;
    case 11:
      board.total = 3;
      board.active = 2;
      board.focus = 0;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, UINT32_MAX, UINT32_MAX);
      addRow(board, "S02", "LFM 2.5", BuddyState::Generating, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::Idle, 8200, 0);
      board.totalKnown = true;
      board.totalTokens = 8589934590ULL;
      break;
    case 12:
      // Every value the bridge could not verify stays unknown, never zero.
      board.total = 2;
      board.active = 1;
      board.focus = 1;
      addRow(board, "S01", "", BuddyState::Idle, 0, 0, false, false);
      addRow(board, "S02", "", BuddyState::Working, 0, 0, false, false);
      break;
    case 13:
      board.total = 1;
      board.active = 1;
      board.focus = 0;
      board.manual = 0;
      board.manualMode = true;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      board.totalKnown = true;
      board.totalTokens = 12500;
      break;
    default:
      // Variant 3 and anything else: the design sheet's reference case.
      board.total = 3;
      board.active = 2;
      board.focus = 0;
      addRow(board, "S01", "DeepSeek", BuddyState::Working, 12500, 0);
      addRow(board, "S02", "LFM 2.5", BuddyState::Generating, 45000, 0);
      addRow(board, "S03", "Qwen", BuddyState::Idle, 8200, 0);
      board.totalKnown = true;
      board.totalTokens = 65700;
      break;
  }
  d.setSessions(board);
}

}  // namespace

int main(int argc,char** argv) {
  if(argc!=10 && argc!=11) return 2;
  int args[10] = {0};
  for(int i=0;i<argc-1;++i) args[i]=atoi(argv[i+1]);
  const int screen=args[0], status=args[1], profile=args[2], quiet=args[3], time=args[4],
            age=args[5], previous=args[6], pageAge=args[7], language=args[8],
            sessionVariant=args[9];
  if(screen<0 || screen>=7 || status<0 || status>=12 || previous<0 || previous>=12 ||
     profile<0 || profile>6 || language<0 || language>=kLanguageCount ||
     sessionVariant<0 || sessionVariant>13) return 2;
  StateManager d;
  d.begin(0);
  d.setState(BuddyState(status),0);
  auto& a=d.mutableMetrics();
  Versions v;
  snprintf(v.firmware,sizeof(v.firmware),"%s",kFirmwareVersion);
  v.protocol=1;
  const bool missing=profile==1;
  const bool extreme=profile==2;
  const bool degraded=profile==3;
  const bool mcpStress=profile==4;
  const bool interaction=profile==5;
  const bool liveLayout=profile==6;
  d.setMock(!liveLayout);
  if(!missing) {
    d.setModel(extreme?"WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW":
                interaction?"Claude Sonnet 4.5":"Atlas");
    d.setAgent(interaction?"plan":"build");
    d.setLink(LinkState::Connected,degraded?BridgeState::Degraded:BridgeState::Ready,
              degraded?OpenCodeState::Offline:OpenCodeState::Connected);
    v.bridgeKnown=true;
    snprintf(v.bridge,sizeof(v.bridge),"0.2.0");
    // The bridge clears the peer version when OpenCode goes away.
    v.opencodeKnown=!degraded;
    if(!degraded) snprintf(v.opencode,sizeof(v.opencode),"2.4.1");
    a.sessionsKnown=a.elapsedKnown=true;
    // An idle or offline session has no current execution: the real bridge
    // sends zero, never the session lifetime.
    a.elapsedSeconds=(status<=1)?0:(extreme?UINT32_MAX:(interaction?4897:154));
    a.activeSessions=extreme?65535:(interaction?3:2);
    a.pendingPermissions=interaction?3:0;
    a.pendingQuestions=interaction?1:0;
    a.retryAttempt=interaction?2:0;
    a.notifications=interaction?2:0;
    a.tokens.inputKnown=a.tokens.outputKnown=a.tokens.totalKnown=true;
    a.tokens.input=extreme?UINT32_MAX:(interaction?183400:13200);
    a.tokens.output=extreme?UINT32_MAX:(interaction?72400:5200);
    a.tokens.total=uint64_t(a.tokens.input)+a.tokens.output;
    // No verified context occupancy or capacity exists: CTX stays unknown.
    a.tools={511,extreme?UINT32_MAX:18u,1,extreme?uint8_t(255):uint8_t(1),12,3,2,4,6,1};
    a.mcp.known=true;
    if(extreme) { a.mcp.total=255; a.mcp.online=200; a.mcp.count=8; }
    else if(mcpStress) { a.mcp.total=12; a.mcp.online=5; a.mcp.count=8; }
    else { a.mcp.total=7; a.mcp.online=4; a.mcp.count=7; }
    for(unsigned i=0;i<a.mcp.count;++i) {
      snprintf(a.mcp.entries[i].alias,sizeof(a.mcp.entries[i].alias),"MCP-%u",i+1);
      // Two connected entries, then one of each non-connected class.
      a.mcp.entries[i].status=
          i<2?McpStatus::Connected:
          i==2?McpStatus::Pending:
          i==3?McpStatus::Disabled:
          i==4?McpStatus::Failed:
          i==5?McpStatus::NeedsAuth:McpStatus::Unknown;
    }
  }
  d.setVersions(v);
  // The board is only filled on request so the six historical sheets are
  // pixel-identical to Phase 4.1 unless a multi-session variant is asked for.
  if (screen == 6 || sessionVariant > 0) fillSessions(d, sessionVariant);
  AnimationEngine engine;
  engine.begin(0);
  engine.tick(0,BuddyState(previous),quiet);
  engine.tick(time-age,BuddyState(status),quiet);
  engine.tick(time,BuddyState(status),quiet);
  ui::Canvas g;
  if(!ui::initCanvas(g)) return 1;
  ui::drawScreen(g,ScreenId(screen),d,BuddyFace{},engine.frame(),"",pageAge,
                 languageFrom(uint8_t(language)));
  puts("P6\n240 240\n255");
  for(int y=0;y<240;++y) for(int x=0;x<240;++x) {
    uint32_t color=ui::colors[ui::Night];
    if(x>=10 && y>=10 && x<230 && y<230) {
      const auto pixel=g.readPixelRGB(x-10,y-10);
      color=(uint32_t(pixel.R8())<<16)|(pixel.G8()<<8)|pixel.B8();
    }
    if((x-120)*(x-120)+(y-120)*(y-120)>120*120) color=0;
    putchar(color>>16); putchar(color>>8); putchar(color);
  }
}
