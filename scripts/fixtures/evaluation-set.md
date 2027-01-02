# 평가 문제 세트

총 50장: 저장소의 sample-problem.jpg 1장과 cost-problems.json의 49장을 사용한다. JSON의 기존 12문제에 37문제를 추가했다.
기존 sample-arithmetic의 기대 정답은 ③ 82이다. 나머지 49장의 유형과 기대 정답 또는 기대 판정은 JSON의 category와 expectedAnswer에 있다.

- 답을 구할 수 있는 문제 30장: 기존 이미지 1장과 JSON 29장. 이 중 표 5장, 문자로 그린 간단한 그림 5장.
- 풀 수 없음 20장: 문제 잘림, 문제 없음, 여러 문제, 읽을 수 없음 각 5장.

## 이미지 생성과 준비 확인
저장소 루트에서 다음 명령을 실행한다. 출력 폴더는 새 경로를 사용한다.

```sh
swift -module-cache-path /tmp/paxo-cost-swift-module-cache scripts/cost-fixtures.swift scripts/fixtures/cost-problems.json /tmp/paxo-eval-fixtures
node scripts/measure-api-cost.mjs --dry-run --images /tmp/paxo-eval-fixtures --output /tmp/paxo-eval-dry-run --repeats 1 --max-solves 50
```

생성기는 JSON의 49장을 JPG로 만들며 측정 스크립트는 기존 이미지 1장을 별도로 더한다. 기본 max-solves는 24이므로 전체 확인에는 50을 지정한다. dry-run은 API 호출이나 정답 채점을 하지 않는다.

합성 이미지는 실제 사용자 캡처의 분포를 대표하지 않는다. 표와 그림은 문자 기반이며 흐림과 잘림은 인위적으로 만들었다. 결과를 일반화하기 전에 실제 사용 조건에 가까운 별도 자료로 검증해야 한다.