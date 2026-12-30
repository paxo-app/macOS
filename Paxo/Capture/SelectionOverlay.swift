import AppKit

/// 반환 rect는 전역 화면 좌표(AppKit, 좌하단 원점).
@MainActor
enum SelectionOverlay {
    static func selectRegion() async -> (rect: CGRect, screen: NSScreen)? {
        await withCheckedContinuation { continuation in
            SelectionSession.shared.begin { result in
                continuation.resume(returning: result)
            }
        }
    }
}

/// 드래그가 끝난 선택 영역을 캡처할지, 취소할지, 다시 고르게 할지 정한다.
enum SelectionSizeCheck: Equatable {
    case cancelled
    case tooSmall
    case accepted

    /// 여백을 2pt만 두고 골라도 8pt 글씨 한 줄(높이 14)과 10pt 글씨의 "3+5"(너비 24)는 통과하는 값이다.
    static let minimumSize = CGSize(width: 24, height: 14)
    /// 클릭할 때 손이 조금 흔들린 것은 드래그로 보지 않는다.
    private static let clickTolerance: CGFloat = 4

    init(_ size: CGSize) {
        if size.width <= Self.clickTolerance, size.height <= Self.clickTolerance {
            self = .cancelled
        } else if size.width < Self.minimumSize.width || size.height < Self.minimumSize.height {
            self = .tooSmall
        } else {
            self = .accepted
        }
    }
}

@MainActor
final class SelectionSession {
    static let shared = SelectionSession()

    private var windows: [SelectionWindow] = []
    private var completion: (((rect: CGRect, screen: NSScreen)?) -> Void)?
    private var finished = false

    func begin(completion: @escaping ((rect: CGRect, screen: NSScreen)?) -> Void) {
        guard windows.isEmpty else {
            completion(nil)
            return
        }
        self.completion = completion
        finished = false

        for screen in NSScreen.screens {
            let window = SelectionWindow(screen: screen, session: self)
            windows.append(window)
            window.makeKeyAndOrderFront(nil)
        }
        NSApp.activate(ignoringOtherApps: true)
        NSCursor.crosshair.set()
    }

    func finish(rect: CGRect?, screen: NSScreen?) {
        guard !finished else { return }
        finished = true

        for window in windows {
            window.orderOut(nil)
        }
        windows.removeAll()
        NSCursor.arrow.set()

        let completion = self.completion
        self.completion = nil

        if let rect, let screen {
            completion?((rect, screen))
        } else {
            completion?(nil)
        }
    }
}

private final class SelectionWindow: NSWindow {
    init(screen: NSScreen, session: SelectionSession) {
        super.init(
            contentRect: screen.frame,
            styleMask: .borderless,
            backing: .buffered,
            defer: false
        )
        level = .screenSaver
        backgroundColor = .clear
        isOpaque = false
        hasShadow = false
        ignoresMouseEvents = false

        let view = SelectionView(screen: screen, session: session)
        contentView = view
        makeFirstResponder(view)
    }

    override var canBecomeKey: Bool { true }
}

private final class SelectionView: NSView {
    private let screen: NSScreen
    private unowned let session: SelectionSession
    private var startPoint: CGPoint?
    private var currentRect: CGRect = .zero
    private var hint = "풀이할 영역을 드래그하세요  ·  Esc 취소"

    init(screen: NSScreen, session: SelectionSession) {
        self.screen = screen
        self.session = session
        super.init(frame: .zero)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override var acceptsFirstResponder: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.black.withAlphaComponent(0.25).setFill()
        bounds.fill()

        guard currentRect.width > 0 else {
            drawHint()
            return
        }
        NSColor.clear.setFill()
        currentRect.fill(using: .copy)
        NSColor.controlAccentColor.setStroke()
        let path = NSBezierPath(rect: currentRect)
        path.lineWidth = 2
        path.stroke()
    }

    /// 딤 위에 직접 그린다 — 플로팅 패널은 딤에 가려진다
    private func drawHint() {
        let text = hint as NSString
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 15, weight: .medium),
            .foregroundColor: NSColor.white,
            .paragraphStyle: paragraph,
        ]
        let size = text.size(withAttributes: attrs)
        let padding = NSSize(width: 24, height: 12)
        let boxWidth = size.width + padding.width * 2
        let boxHeight = size.height + padding.height * 2
        let boxRect = NSRect(
            x: bounds.midX - boxWidth / 2,
            y: bounds.maxY - boxHeight - 80,
            width: boxWidth,
            height: boxHeight
        )
        NSColor.black.withAlphaComponent(0.55).setFill()
        NSBezierPath(roundedRect: boxRect, xRadius: 10, yRadius: 10).fill()
        text.draw(
            at: NSPoint(x: boxRect.midX - size.width / 2, y: boxRect.midY - size.height / 2),
            withAttributes: attrs
        )
    }

    override func mouseDown(with event: NSEvent) {
        startPoint = convert(event.locationInWindow, from: nil)
        currentRect = .zero
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        guard let start = startPoint else { return }
        let point = convert(event.locationInWindow, from: nil)
        currentRect = CGRect(
            x: min(start.x, point.x),
            y: min(start.y, point.y),
            width: abs(start.x - point.x),
            height: abs(start.y - point.y)
        )
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        defer { startPoint = nil }
        guard let window else {
            session.finish(rect: nil, screen: nil)
            return
        }
        switch SelectionSizeCheck(currentRect.size) {
        case .cancelled:
            session.finish(rect: nil, screen: nil)
            return
        case .tooSmall:
            // 선택 화면을 닫지 않아 단축키를 다시 누르지 않고 바로 다시 고를 수 있다
            hint = "조금 더 크게 선택해 주세요  ·  Esc 취소"
            currentRect = .zero
            needsDisplay = true
            return
        case .accepted:
            break
        }
        let globalRect = CGRect(
            x: window.frame.minX + currentRect.minX,
            y: window.frame.minY + currentRect.minY,
            width: currentRect.width,
            height: currentRect.height
        )
        session.finish(rect: globalRect, screen: screen)
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 {  // Escape
            session.finish(rect: nil, screen: nil)
        } else {
            super.keyDown(with: event)
        }
    }
}
