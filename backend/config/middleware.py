from django.core.exceptions import RequestDataTooBig
from django.http import JsonResponse


class RequestSizeLimitMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_exception(self, request, exception):
        if isinstance(exception, RequestDataTooBig):
            return JsonResponse(
                {
                    "detail": "Request is too large.",
                    "code": "request_too_large",
                    "max_document_mb": 20,
                },
                status=413,
            )
        return None
