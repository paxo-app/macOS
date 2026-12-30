import CoreGraphics
import Testing

@testable import Paxo

struct SelectionSizeCheckTests {
    @Test(arguments: [CGSize(width: 0, height: 0), CGSize(width: 4, height: 4)])
    func clickWithoutDraggingCancels(size: CGSize) {
        #expect(SelectionSizeCheck(size) == .cancelled)
    }

    @Test(arguments: [
        CGSize(width: 5, height: 5), CGSize(width: 23, height: 200), CGSize(width: 200, height: 13),
        CGSize(width: 200, height: 0),
    ])
    func unreadablySmallDragAsksToSelectAgain(size: CGSize) {
        #expect(SelectionSizeCheck(size) == .tooSmall)
    }

    /// 10pt 글씨의 "3+5"를 여백 2pt로 고르면 24×17이다.
    @Test(arguments: [CGSize(width: 24, height: 14), CGSize(width: 24, height: 17), CGSize(width: 800, height: 600)])
    func shortOneLineProblemIsAccepted(size: CGSize) {
        #expect(SelectionSizeCheck(size) == .accepted)
    }
}
