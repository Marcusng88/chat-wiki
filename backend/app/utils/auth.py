import logging
from functools import cache
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient
from jwt.exceptions import PyJWKClientConnectionError

from app.utils.config import settings

logger = logging.getLogger(__name__)
_bearer = HTTPBearer(auto_error=False)


@cache
def _jwks_client(issuer: str) -> PyJWKClient:
    return PyJWKClient(f"{issuer}/.well-known/jwks.json", timeout=5)


def get_user_id(credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> str:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bearer token required",
                            headers={"WWW-Authenticate": "Bearer"})

    token = credentials.credentials
    issuer = f"{settings.supabase_url.rstrip('/')}/auth/v1"
    try:
        algorithm = jwt.get_unverified_header(token).get("alg")
        if algorithm in ("ES256", "RS256"):
            signing_key = _jwks_client(issuer).get_signing_key_from_jwt(token)
            if signing_key.algorithm_name != algorithm:
                raise jwt.InvalidAlgorithmError
            key = signing_key.key
        elif algorithm == "HS256" and settings.supabase_jwt_secret:
            key = settings.supabase_jwt_secret
        else:
            raise jwt.InvalidAlgorithmError
        payload = jwt.decode(
            token,
            key,
            algorithms=[algorithm],
            audience="authenticated",
            issuer=issuer,
            options={"require": ["exp", "sub"]},
        )
        return str(UUID(payload["sub"]))
    except PyJWKClientConnectionError:
        logger.warning("Supabase signing keys unavailable")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Authentication unavailable") from None
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token",
                            headers={"WWW-Authenticate": "Bearer"}) from None
