/** Explain known OAuth failures without displaying arbitrary provider text from the URL. */
export function signInErrorMessage(code: string): string {
  switch (code.toLowerCase()) {
    case "session_unavailable":
      return "Sign-in is temporarily unavailable. Please try again.";
    case "sign_up_not_allowed":
    case "signup_disabled":
      return "This Google email has not been provisioned. Choose the Google account matching your invitation, or ask an administrator to provision your Google email address.";
    case "account_not_linked":
    case "unable_to_link_account":
      return "Your Google account could not be linked to the existing user. Ask an administrator to check the account-linking configuration.";
    case "state_mismatch":
    case "state_not_found":
    case "state_expired":
      return "This sign-in attempt expired or its browser cookie could not be matched. Start again using the same browser and site address throughout.";
    case "invalid_code":
      return "Google's authorization code could not be exchanged. Start sign-in again. If it keeps failing, check the Google client credentials and callback URL.";
    case "access_denied":
      return "Google sign-in was cancelled or access was denied. Try again with an allowed Google account.";
    default:
      return "Sign-in could not be completed. Try again; if it keeps failing, share the error code below with the administrator.";
  }
}
export const safeErrorCode = (code: string): string => /^[a-zA-Z0-9_-]{1,80}$/.test(code) ? code : "unknown_error";
