# agent-inbox

에이전트가 일하는 동안 떠오른 생각을, 작업을 끊지 않고 넣어 두는 인박스입니다. 하던 일이 끝나면 에이전트가 꺼내 처리합니다.

*An inbox for ideas you have while a coding agent works. It comes as an [Agent Skill](https://agentskills.io) for any agent, and as a Claude Code mod with a panel.*

| | 범용 스킬 | Claude Code mod |
| --- | --- | --- |
| 쓰는 곳 | Codex, Cursor 등 스킬을 지원하는 에이전트 | Claude Code |
| `+ 내용` 넣기 | 에이전트가 읽고 넣음 | 모델을 거치지 않고 바로 들어감 |
| 작업이 끝난 뒤 처리 | 에이전트가 스킬의 안내를 보고 확인 | 자동으로 넘어감 |
| 화면 | 없음 | 패널, 입력창 위 표시줄, 새 제안 알림 |
| 저장 위치 | 프로젝트의 `.agent-inbox/` | Claude Code의 플러그인 저장소 |

**두 인박스는 서로 이어지지 않습니다.** Claude Code에서는 mod를 쓰세요.

## 설치

### 모든 에이전트 (스킬)

Python 3.9 이상이 필요합니다.

```sh
npx skills add selenehyun/agent-inbox
```

### Claude Code (mod)

터미널의 Claude Code 입력창에서 실행하고, `y`로 마켓플레이스를 추가한 뒤 설치 범위를 고릅니다.

```
/plugin install idea-inbox --marketplace selenehyun/agent-inbox
```

데스크톱 앱에서는 입력창 옆 **+** → **Plugins** → **Add marketplace**에 `selenehyun/agent-inbox`를 넣고 **Add plugin**을 누릅니다.

## 사용법

| 입력 | 뜻 |
| --- | --- |
| `+ 내용` | 보관 (줄마다 `+`를 붙이면 여러 개) |
| `+! 내용` | 급한 항목: 먼저 처리 |
| `+# 내용` | 메모: 에이전트가 처리하지 않음 |
| `+@15:00 내용` | 그 시각 이후에 처리 (Claude Code만) |

에이전트가 스스로 발견한 버그나 아이디어는 제안으로 들어가며, 승인해야 처리합니다.

스킬에서는 "인박스 처리해줘"라고 말하면 되고, Claude Code에서는 `/inbox`나 패널을 씁니다.

## 알아 둘 것

- 스킬은 인박스를 프로젝트의 `.agent-inbox/`에 **암호화하지 않고** 저장합니다. 이 폴더는 스스로 Git에서 제외됩니다.
- Claude Code mod는 긴 항목을 요약할 때 그 내용을, 예시를 만들 때 최근 대화 일부를 Claude Haiku에 보냅니다. 예시는 플러그인 설정에서 끌 수 있습니다.
- 화면과 안내 문구는 한국어입니다.

## 개발

```sh
python3 -m unittest discover tests
claude plugin test claude-code
claude plugin validate .
```
