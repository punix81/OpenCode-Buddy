#include <ArduinoJson.h>

#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>

#include "FrameWriter.h"
#include "ProtocolParser.h"
#include "StateManager.h"

namespace {

int failures = 0;

void check(bool condition, const std::string& message) {
  if (!condition) {
    std::cerr << "FAIL " << message << "\n";
    ++failures;
  }
}

const char* codeName(buddy::ParseCode code) {
  switch (code) {
    case buddy::ParseCode::Ok: return "Ok";
    case buddy::ParseCode::Ignored: return "Ignored";
    case buddy::ParseCode::Duplicate: return "Duplicate";
    case buddy::ParseCode::Gap: return "Gap";
    case buddy::ParseCode::ParseError: return "ParseError";
    case buddy::ParseCode::TooLong: return "TooLong";
    case buddy::ParseCode::UnknownType: return "UnknownType";
    case buddy::ParseCode::VersionError: return "VersionError";
    case buddy::ParseCode::BoundsError: return "BoundsError";
    case buddy::ParseCode::InternalError: return "InternalError";
  }
  return "?";
}

buddy::ParseCode expectedCode(const char* name) {
  if (strcmp(name, "E_PARSE") == 0) return buddy::ParseCode::ParseError;
  if (strcmp(name, "E_TOO_LONG") == 0) return buddy::ParseCode::TooLong;
  if (strcmp(name, "E_UNKNOWN_TYPE") == 0) return buddy::ParseCode::UnknownType;
  if (strcmp(name, "E_VERSION") == 0) return buddy::ParseCode::VersionError;
  if (strcmp(name, "E_BOUNDS") == 0) return buddy::ParseCode::BoundsError;
  return buddy::ParseCode::InternalError;
}

std::string serializeVariant(JsonVariantConst value) {
  char buffer[2048];
  const size_t length = serializeJson(value, buffer, sizeof(buffer));
  return std::string(buffer, length);
}

// Advances the peer sequence with valid heartbeats so a standalone vector with
// seq=N is tested as a message that follows seq 1..N-1.
void alignSequence(buddy::ProtocolParser& parser, buddy::StateManager& state, uint32_t seq,
                   uint32_t now = 1000) {
  for (uint32_t i = 1; i < seq; ++i) {
    const std::string heartbeat =
        std::string("{\"v\":1,\"type\":\"heartbeat\",\"seq\":") + std::to_string(i) + "}";
    parser.handleLine(heartbeat.c_str(), heartbeat.size(), now, state);
  }
}

bool isDeviceInbound(const char* type) {
  return strcmp(type, "ready") == 0 || strcmp(type, "config") == 0 ||
         strcmp(type, "state") == 0 || strcmp(type, "mcp_status") == 0 ||
         strcmp(type, "sessions") == 0 ||
         strcmp(type, "heartbeat") == 0 || strcmp(type, "ack") == 0 ||
         strcmp(type, "error") == 0;
}

buddy::ParseCode feed(buddy::ProtocolParser& parser, buddy::StateManager& state,
                      const std::string& line, uint32_t now = 1000) {
  return parser.handleLine(line.c_str(), line.size(), now, state);
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: test_protocol <messages.json>\n";
    return 2;
  }
  std::ifstream input(argv[1]);
  if (!input) {
    std::cerr << "cannot read " << argv[1] << "\n";
    return 2;
  }
  std::stringstream buffer;
  buffer << input.rdbuf();
  const std::string text = buffer.str();

  JsonDocument document;
  if (deserializeJson(document, text.c_str(), text.size()) != DeserializationError::Ok) {
    std::cerr << "vectors are not valid JSON\n";
    return 2;
  }

  JsonArrayConst valid = document["valid"].as<JsonArrayConst>();
  for (JsonVariantConst item : valid) {
    const char* name = item["name"] | "";
    const std::string line = serializeVariant(item["message"]);
    const char* type = item["message"]["type"] | "";

    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const uint32_t seq = item["message"]["seq"] | 0;
    alignSequence(parser, state, seq);
    const buddy::ParseCode code = feed(parser, state, line);
    const buddy::ParseCode expected =
        isDeviceInbound(type) ? buddy::ParseCode::Ok : buddy::ParseCode::UnknownType;
    check(code == expected,
          std::string(name) + " expected=" + codeName(expected) + " actual=" + codeName(code));
  }

  JsonArrayConst invalid = document["invalid"].as<JsonArrayConst>();
  for (JsonVariantConst item : invalid) {
    const char* name = item["name"] | "";
    std::string line;
    const char* raw = nullptr;
    if (item["line"].is<const char*>()) {
      raw = item["line"].as<const char*>();
    }
    if (raw != nullptr) {
      line = raw;
    } else {
      line = serializeVariant(item["message"]);
    }
    const char* type = item["message"]["type"] | "";

    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const uint32_t seq = item["message"]["seq"] | 0;
    alignSequence(parser, state, seq);
    const buddy::ParseCode code = feed(parser, state, line);
    buddy::ParseCode expected = expectedCode(item["error"] | "");
    // Device-side parser rejects messages that only flow device -> bridge,
    // even if their payload is otherwise valid.
    if (strcmp(type, "hello") == 0 || strcmp(type, "interaction") == 0 ||
        strcmp(type, "resync") == 0) {
      expected = buddy::ParseCode::UnknownType;
    }
    check(code == expected,
          std::string(name) + " expected=" + codeName(expected) + " actual=" + codeName(code));
  }

  // Sequence handling and ACK.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string ready =
        "{\"v\":1,\"type\":\"ready\",\"seq\":1,\"data\":{\"bridge\":\"0.2.0\",\"proto\":1,\"run\":\"abcd1234\"}}";
    const std::string config =
        "{\"v\":1,\"type\":\"config\",\"seq\":2,\"data\":{\"language\":\"en\",\"quietMode\":true,"
        "\"autoReturnSeconds\":60,\"gestures\":{\"debounceMs\":35,\"doublePressWindowMs\":350,"
        "\"longPressMs\":1500,\"veryLongPressMs\":5000},\"source\":\"live\"}}";
    const std::string stateLine =
        "{\"v\":1,\"type\":\"state\",\"seq\":3,\"data\":{\"status\":\"working\",\"activeSessions\":1,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";

    check(feed(parser, state, ready) == buddy::ParseCode::Ok, "sequence ready");
    check(feed(parser, state, config) == buddy::ParseCode::Ok, "sequence config");
    check(feed(parser, state, stateLine) == buddy::ParseCode::Ok, "sequence state");

    uint32_t ack = 0;
    check(parser.takeAck(ack) && ack == 3, "ack value");
    check(feed(parser, state, stateLine) == buddy::ParseCode::Duplicate, "duplicate");
    check(feed(parser, state, config) == buddy::ParseCode::Ignored, "stale");
    check(feed(parser, state,
               "{\"v\":1,\"type\":\"heartbeat\",\"seq\":6}") == buddy::ParseCode::Gap,
          "gap");

    uint32_t expected = 0, received = 0;
    check(parser.takeResync(expected, received) && expected == 4 && received == 6, "resync values");

    const std::string state6 =
        "{\"v\":1,\"type\":\"state\",\"seq\":6,\"data\":{\"status\":\"idle\",\"activeSessions\":0,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"unknown\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, state6) == buddy::ParseCode::Ok, "state after resync");
    check(state.state() == buddy::BuddyState::Idle, "state applied after resync");
  }

  // Invalid input must not corrupt the last valid state.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string working =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"working\",\"activeSessions\":1,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, working) == buddy::ParseCode::Ok, "working state");
    const std::string bad =
        "{\"v\":1,\"type\":\"state\",\"seq\":2,\"data\":{\"status\":\"nope\",\"activeSessions\":1,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, bad) == buddy::ParseCode::BoundsError, "bad status rejected");
    check(state.state() == buddy::BuddyState::Working, "state preserved after invalid input");
  }

  // USB CDC self-reception: a fragment of the device's own transmission can
  // precede the first host frame after boot. The intact frame is recovered,
  // validated exactly as before, counted, and the sequence stays coherent.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string ready =
        "{\"v\":1,\"type\":\"ready\",\"seq\":1,\"data\":{\"bridge\":\"0.2.0\",\"proto\":1,\"run\":\"abcd1234\"}}";
    check(feed(parser, state, std::string("BUDDY-PROBE ms=1") + ready) == buddy::ParseCode::Ok,
          "frame recovered after text prefix");
    check(parser.linkReady(), "recovered ready sets the link");
    check(parser.framingResyncs() == 1, "framing resync counted");

    const std::string config =
        "{\"v\":1,\"type\":\"config\",\"seq\":2,\"data\":{\"autoReturnSeconds\":60,"
        "\"gestures\":{\"debounceMs\":35,\"doublePressWindowMs\":350,"
        "\"longPressMs\":1500,\"veryLongPressMs\":5000},\"source\":\"live\"}}";
    check(feed(parser, state, config) == buddy::ParseCode::Ok, "config after recovered ready");

    // A truncated self-hello that already starts with '{' is skipped as well.
    buddy::ProtocolParser second;
    buddy::StateManager secondState;
    second.begin(1, "0.2.0");
    secondState.begin(0);
    check(feed(second, secondState,
               std::string("{\"v\":1,\"type\":\"hello\",\"seq\":1,") + ready) ==
              buddy::ParseCode::Ok,
          "frame recovered after JSON prefix");
    check(second.framingResyncs() == 1, "JSON prefix resync counted");

    // A line without any complete peer frame stays an error and leaves the
    // sequence untouched.
    buddy::ProtocolParser third;
    buddy::StateManager thirdState;
    third.begin(1, "0.2.0");
    thirdState.begin(0);
    check(feed(third, thirdState, "BUDDY-PROBE {\"v\":1,\"type\":\"hello\"}") ==
              buddy::ParseCode::ParseError,
          "no peer frame is still an error");
    check(third.framingResyncs() == 0, "rejected line is not counted");
    check(feed(third, thirdState, ready) == buddy::ParseCode::Ok, "sequence untouched by the error");
  }

  // Tokens total is computed when absent, and mock source is propagated.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string line =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"idle\",\"activeSessions\":0,"
        "\"tokens\":{\"input\":10,\"output\":5,\"contextPct\":null},"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"unknown\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"mock\"}}";
    check(feed(parser, state, line) == buddy::ParseCode::Ok, "tokens state");
    check(state.metrics().tokens.total == 15, "tokens total");
    check(state.mockSource(), "mock source");
  }

  // Only supplied fields are present. Full snapshots replace prior optional metrics.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string tail = R"(,"connection":{"bridge":"ready","opencode":"connected"},"versions":{"bridge":"0.2.0","protocol":1},"source":"live"}})";
    auto snapshot = [&](int seq, const std::string& fields) {
      const std::string line = R"({"v":1,"type":"state","seq":)" + std::to_string(seq)
          + R"(,"data":{"status":"success","activeSessions":0,)" + fields + tail;
      return feed(parser, state, line, seq * 1000);
    };
    check(snapshot(1, R"("tokens":{"input":0},"tools":{"failed":0})") == buddy::ParseCode::Ok,
          "partial telemetry accepted");
    const auto& a = state.metrics();
    check(a.sessionsKnown && !a.elapsedKnown && a.tools.known == 2, "zero vs missing tools and time");
    check(a.tokens.inputKnown && !a.tokens.outputKnown && !a.tokens.totalKnown, "missing token components");
    check(snapshot(2, R"("tokens":{"input":4294967295,"output":4294967295})") == buddy::ParseCode::Ok,
          "largest token components accepted");
    check(a.tokens.totalKnown && a.tokens.total == 8589934590ULL && !a.tools.known, "wide derived total");
    check(state.stateSince() == 1000, "unchanged snapshot preserves entry time");
    state.tick(6000);
    check(snapshot(3, R"("elapsedSeconds":0)") == buddy::ParseCode::Ok, "repeated success after TTL");
    check(state.state() == buddy::BuddyState::Idle && a.elapsedKnown, "expired celebration stays expired");
    state.setState(buddy::BuddyState::Working, 7000);
    state.setState(buddy::BuddyState::Success, 8000);
    check(state.stateSince() == 8000 && state.isTerminal(), "new execution can celebrate");
  }

  // Config is exposed to the caller and clamped values are reported.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string config =
        "{\"v\":1,\"type\":\"config\",\"seq\":1,\"data\":{\"language\":\"fr\",\"quietMode\":true,"
        "\"autoReturnSeconds\":60,\"gestures\":{\"debounceMs\":5,\"doublePressWindowMs\":350,"
        "\"longPressMs\":1500,\"veryLongPressMs\":5000},\"source\":\"mock\"}}";
    check(feed(parser, state, config) == buddy::ParseCode::Ok, "config accepted");
    buddy::ProtocolConfig applied;
    check(parser.takeConfig(applied) && applied.valid, "config pending");
    check(applied.languageSet && applied.quietSet, "config preferences explicit");
    check(applied.language == 1 && applied.quiet && applied.mock, "config values");
    check(applied.debounceMs == 10, "config clamp");
    const char* warning = nullptr;
    check(parser.takeWarning(warning) && strcmp(warning, "E_BOUNDS") == 0, "config warning");
  }

  // A host that does not own a preference omits it: the device keeps its value.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string config =
        "{\"v\":1,\"type\":\"config\",\"seq\":1,\"data\":{\"autoReturnSeconds\":60,"
        "\"gestures\":{\"debounceMs\":35,\"doublePressWindowMs\":350,"
        "\"longPressMs\":1500,\"veryLongPressMs\":5000},\"source\":\"live\"}}";
    check(feed(parser, state, config) == buddy::ParseCode::Ok, "config without preferences");
    buddy::ProtocolConfig applied;
    check(parser.takeConfig(applied) && applied.valid, "config without preferences pending");
    check(!applied.languageSet && !applied.quietSet, "preferences stay owned by the device");
  }

  // Line boundary: 2047 bytes accepted, 2048 rejected.
  {
    const std::string base = "{\"v\":1,\"type\":\"heartbeat\",\"seq\":1}";
    std::string maxLine = base;
    maxLine.append(2047 - base.size(), ' ');
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    check(feed(parser, state, maxLine) == buddy::ParseCode::Ok, "2047-byte line");

    std::string overLine = base;
    overLine.append(2048 - base.size(), ' ');
    check(feed(parser, state, overLine) == buddy::ParseCode::TooLong, "2048-byte line rejected");
  }

  // Re-announcement: a device that restarts its bridge session must accept a
  // fresh peer sequence starting at 1.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string ready =
        "{\"v\":1,\"type\":\"ready\",\"seq\":1,\"data\":{\"bridge\":\"0.2.0\",\"proto\":1,\"run\":\"abcd1234\"}}";
    const std::string config =
        "{\"v\":1,\"type\":\"config\",\"seq\":2,\"data\":{\"language\":\"en\",\"quietMode\":false,"
        "\"autoReturnSeconds\":60,\"gestures\":{\"debounceMs\":35,\"doublePressWindowMs\":350,"
        "\"longPressMs\":1500,\"veryLongPressMs\":5000},\"source\":\"live\"}}";
    check(feed(parser, state, ready) == buddy::ParseCode::Ok, "reannounce ready");
    check(feed(parser, state, config) == buddy::ParseCode::Ok, "reannounce config");

    parser.resetSession();
    check(!parser.linkReady(), "resetSession clears link");
    check(feed(parser, state, ready) == buddy::ParseCode::Ok, "fresh session accepts seq 1");
    uint32_t ack = 0;
    check(parser.takeAck(ack) && ack == 1, "fresh session ack");
  }

  // FrameWriter: one call, newline included, never a partial frame.
  {
    class FakeSink : public buddy::FrameSink {
     public:
      int free = 0;
      int reported = 0;
      size_t limit = 0;
      size_t written = 0;
      char captured[2048] = {0};
      int availableForWrite() override { return free; }
      size_t write(const char* data, size_t length) override {
        const size_t allowed = limit == 0 ? length : (length < limit ? length : limit);
        memcpy(captured + written, data, allowed);
        written += allowed;
        return allowed;
      }
    };

    char buffer[64];
    const char* frame = "{\"v\":1,\"type\":\"heartbeat\",\"seq\":1}";
    const size_t length = strlen(frame);
    memcpy(buffer, frame, length);

    FakeSink sink;
    buddy::FrameWriter writer(sink);

    sink.free = static_cast<int>(length + 1);
    check(writer.send(buffer, length, sizeof(buffer)) == buddy::SendResult::Sent, "frame exact fit");
    check(sink.written == length + 1, "frame includes newline");
    check(sink.captured[length] == '\n', "frame newline last");

    sink.free = static_cast<int>(length);
    check(writer.send(buffer, length, sizeof(buffer)) == buddy::SendResult::DroppedNoSpace,
          "frame one byte short is dropped");
    check(writer.droppedNoSpace() == 1, "drop counted");

    sink.free = 4096;
    sink.limit = length;
    check(writer.send(buffer, length, sizeof(buffer)) == buddy::SendResult::DroppedPartial,
          "short write reported");
    check(writer.droppedPartial() == 1, "partial counted");

    check(writer.send(buffer, 64, sizeof(buffer)) == buddy::SendResult::DroppedTooLong,
          "frame larger than the buffer rejected");
  }

  // Over-long text fields are out of bounds, not parse errors.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string working =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"working\",\"activeSessions\":1,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, working) == buddy::ParseCode::Ok, "bounds baseline state");
    const std::string longAgent =
        "{\"v\":1,\"type\":\"state\",\"seq\":2,\"data\":{\"status\":\"idle\",\"agent\":\"abcdefghijklmnopqrstuvwxyz\","
        "\"activeSessions\":0,\"connection\":{\"bridge\":\"ready\",\"opencode\":\"unknown\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, longAgent) == buddy::ParseCode::BoundsError, "long agent is bounds error");
    check(state.state() == buddy::BuddyState::Working, "state preserved after long agent");
  }

  // A 64-bit total is derived when the bridge omits the uint32 field.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string wideTotal =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"working\",\"activeSessions\":1,"
        "\"tokens\":{\"input\":4294967295,\"output\":4294967295},"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, wideTotal) == buddy::ParseCode::Ok, "wide total accepted");
    const auto& tokens = state.metrics().tokens;
    check(tokens.inputKnown && tokens.outputKnown, "wide operands known");
    check(tokens.totalKnown, "derived total known");
    check(tokens.total == 8589934590ull, "derived total is 64-bit");
  }

  // A value above the uint32 protocol field is rejected by the parser, never
  // wrapped into a plausible counter. The state stays unknown.
  {
    for (const char* field : {"input", "output", "total"}) {
      buddy::ProtocolParser parser;
      buddy::StateManager state;
      parser.begin(1, "0.2.0");
      state.begin(0);
      const std::string line =
          std::string("{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"working\","
                      "\"activeSessions\":1,\"tokens\":{\"") +
          field +
          "\":4294967296},\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
          "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
      check(feed(parser, state, line) == buddy::ParseCode::ParseError, "uint32 overflow rejected");
      const auto& tokens = state.metrics().tokens;
      check(!tokens.inputKnown && !tokens.outputKnown && !tokens.totalKnown,
            "overflow leaves counters unknown");
    }
  }

  // One unrepresentable operand is unknown; the other stays usable and the
  // total cannot be fabricated.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string unknownInput =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"working\",\"activeSessions\":1,"
        "\"tokens\":{\"input\":null,\"output\":5},"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(parser, state, unknownInput) == buddy::ParseCode::Ok, "unknown input accepted");
    const auto& tokens = state.metrics().tokens;
    check(!tokens.inputKnown, "unknown input stays unknown");
    check(tokens.outputKnown && tokens.output == 5, "known output survives");
    check(!tokens.totalKnown, "total is not fabricated from one operand");
  }

  // Optional OpenCode version behind the advertised capability.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    const std::string withVersion =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"idle\",\"activeSessions\":0,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1,\"opencode\":\"2.4.1\"},"
        "\"source\":\"live\"}}";
    check(feed(parser, state, withVersion) == buddy::ParseCode::Ok, "opencode version accepted");
    check(state.versions().opencodeKnown, "opencode version known");
    check(strcmp(state.versions().opencode, "2.4.1") == 0, "opencode version stored");

    buddy::ProtocolParser noVersionParser;
    noVersionParser.begin(1, "0.2.0");
    state.begin(0);
    const std::string withoutVersion =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"idle\",\"activeSessions\":0,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1},\"source\":\"live\"}}";
    check(feed(noVersionParser, state, withoutVersion) == buddy::ParseCode::Ok,
          "state without opencode version accepted");
    check(!state.versions().opencodeKnown, "opencode version stays unknown");

    buddy::ProtocolParser longParser;
    longParser.begin(1, "0.2.0");
    state.begin(0);
    const std::string tooLong =
        "{\"v\":1,\"type\":\"state\",\"seq\":1,\"data\":{\"status\":\"idle\",\"activeSessions\":0,"
        "\"connection\":{\"bridge\":\"ready\",\"opencode\":\"connected\"},"
        "\"versions\":{\"bridge\":\"0.2.0\",\"protocol\":1,\"opencode\":\"12345678901234567\"},"
        "\"source\":\"live\"}}";
    check(feed(longParser, state, tooLong) == buddy::ParseCode::BoundsError,
          "over-long opencode version is a bounds error");
  }


  // SESSIONS window: the seventh dashboard data, bounded and strictly ordered.
  {
    buddy::ProtocolParser parser;
    buddy::StateManager state;
    parser.begin(1, "0.2.0");
    state.begin(0);
    check(!parser.sessionsSupported(), "no sessions support before a window");
    const std::string window =
        "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"manual\","
        "\"total\":3,\"active\":2,\"clients\":2,\"focus\":1,\"manual\":1,\"ov\":0,"
        "\"tt\":65700,\"tp\":0,\"list\":["
        "{\"a\":\"S01\",\"m\":\"DeepSeek\",\"s\":\"working\",\"k\":3,\"ti\":12500,\"to\":0},"
        "{\"a\":\"S02\",\"m\":\"LFM 2.5\",\"s\":\"generating\",\"k\":3,\"ti\":45000,\"to\":0},"
        "{\"a\":\"S03\",\"m\":\"Qwen\",\"s\":\"idle\"}]}}";
    check(feed(parser, state, window) == buddy::ParseCode::Ok, "sessions window accepted");
    check(parser.sessionsSupported(), "sessions support advertised after a window");
    const buddy::SessionBoard& board = state.sessions();
    check(board.known && board.total == 3 && board.active == 2 && board.clients == 2,
          "sessions counters stored");
    check(board.manualMode && board.focus == 1 && board.manual == 1, "manual focus stored");
    check(board.totalKnown && board.totalTokens == 65700 && !board.totalPartial,
          "cumulative total stored");
    check(board.count == 3 && strcmp(board.rows[1].alias, "S02") == 0, "rows stored in order");
    check(board.rows[1].inputKnown && board.rows[1].outputKnown && board.rows[1].input == 45000,
          "per-session tokens stored");

    struct Reject {
      const char* name;
      const char* frame;
      buddy::ParseCode code;
    };
    const Reject rejects[] = {
        {"descending aliases",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":2,\"active\":0,\"clients\":1,\"focus\":0,\"list\":["
         "{\"a\":\"S02\",\"s\":\"idle\"},{\"a\":\"S01\",\"s\":\"idle\"}]}}",
         buddy::ParseCode::BoundsError},
        {"alias above the wire range",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":1,\"active\":0,\"clients\":1,\"focus\":0,\"list\":["
         "{\"a\":\"S65\",\"s\":\"idle\"}]}}",
         buddy::ParseCode::BoundsError},
        {"focus outside the window",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":1,\"active\":0,\"clients\":1,\"focus\":1,\"list\":["
         "{\"a\":\"S01\",\"s\":\"idle\"}]}}",
         buddy::ParseCode::BoundsError},
        {"token bit without a value",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":1,\"active\":0,\"clients\":1,\"focus\":0,\"list\":["
         "{\"a\":\"S01\",\"s\":\"idle\",\"k\":3,\"ti\":5}]}}",
         buddy::ParseCode::BoundsError},
        {"more rows than tracked sessions",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":1,\"active\":0,\"clients\":1,\"focus\":0,\"list\":["
         "{\"a\":\"S01\",\"s\":\"idle\"},{\"a\":\"S02\",\"s\":\"idle\"}]}}",
         buddy::ParseCode::BoundsError},
        {"partial flag without a total",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":0,\"active\":0,\"clients\":1,\"focus\":-1,\"list\":[],\"tp\":1}}",
         buddy::ParseCode::BoundsError},
        {"unknown field",
         "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
         "\"total\":0,\"active\":0,\"clients\":1,\"focus\":-1,\"list\":[],"
         "\"sessionId\":\"ses_x\"}}",
         buddy::ParseCode::ParseError},
    };
    for (const Reject& reject : rejects) {
      buddy::ProtocolParser invalid;
      buddy::StateManager invalidState;
      invalid.begin(1, "0.2.0");
      invalidState.begin(0);
      check(feed(invalid, invalidState, reject.frame) == reject.code, reject.name);
      check(!invalidState.sessions().known, std::string(reject.name) + " leaves no board");
    }

    // An empty window with focus -1 is the "no session" case and is valid.
    buddy::ProtocolParser empty;
    buddy::StateManager emptyState;
    empty.begin(1, "0.2.0");
    emptyState.begin(0);
    check(feed(empty, emptyState,
               "{\"v\":1,\"type\":\"sessions\",\"seq\":1,\"data\":{\"mode\":\"auto\","
               "\"total\":0,\"active\":0,\"clients\":1,\"focus\":-1,\"list\":[]}}") ==
              buddy::ParseCode::Ok,
          "empty sessions window accepted");
    check(emptyState.sessions().known && emptyState.sessions().count == 0,
          "empty window stored");
  }

  // The triple gesture and the seventh screen are encodable and bounded.
  {
    buddy::ProtocolParser parser;
    parser.begin(1, "0.2.0");
    char buffer[256];
    const size_t length =
        parser.encodeInteraction(buffer, sizeof(buffer), buddy::InteractionGesture::Triple, 6);
    check(length > 0, "triple interaction encoded");
    check(strstr(buffer, "\"gesture\":\"triple\"") != nullptr, "triple gesture name");
    check(strstr(buffer, "\"screen\":6") != nullptr, "seventh screen index");
  }

  // The hello advertises both optional capabilities.
  {
    buddy::ProtocolParser parser;
    parser.begin(7, "0.2.0");
    char buffer[512];
    const size_t length = parser.encodeHello(buffer, sizeof(buffer));
    check(length > 0, "hello encoded");
    check(strstr(buffer, "config.partial") != nullptr, "hello carries config.partial");
    check(strstr(buffer, "state.opencodeVersion") != nullptr,
          "hello carries state.opencodeVersion");
    check(strstr(buffer, "sessions.list") != nullptr, "hello carries sessions.list");
  }

  if (failures == 0) {
    std::cout << "firmware protocol tests: PASS\n";
    return 0;
  }
  std::cerr << "firmware protocol tests: FAIL (" << failures << ")\n";
  return 1;
}
