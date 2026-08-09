# Cosmetic Box v0.4 — Image Optimization

- 새 이미지 업로드 시 브라우저에서 WebP로 변환
- 상세용: 최대 1600px / quality 0.82
- 카드용 thumbnail: 최대 640px / quality 0.76
- 카드에서는 thumbnail 우선 사용, 기존 데이터는 원본 fallback
- 카드 이미지에 loading=lazy, decoding=async 적용
- Storage cacheControl 1년 적용

기존 등록 사진은 자동 변환되지 않습니다. 기존 제품의 사진을 다시 선택해 저장하면 최적화된 새 파일로 교체됩니다.
DB migration은 필요 없습니다. image_paths JSON 안에 thumbnail path를 함께 저장합니다.
