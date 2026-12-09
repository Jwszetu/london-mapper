package api

import (
	"fmt"
	"net/http"
	"net/smtp"
	"strings"
)

func (s *Server) publicBaseURL(r *http.Request) string {
	if s.cfg.AppBaseURL != "" {
		return s.cfg.AppBaseURL
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	host := strings.TrimSpace(r.Host)
	if host == "" {
		host = "localhost:5173"
	}
	return fmt.Sprintf("%s://%s", scheme, host)
}

func (s *Server) sendPasswordResetEmail(toEmail, displayName, resetURL string) error {
	if !s.cfg.SMTPConfigured() {
		return fmt.Errorf("SMTP is not configured")
	}
	from := s.cfg.SMTPFrom
	if from == "" {
		from = s.cfg.SMTPUser
	}
	name := strings.TrimSpace(displayName)
	if name == "" {
		name = "there"
	}

	subject := "Reset your London Mapper password"
	body := fmt.Sprintf(
		"Hi %s,\r\n\r\nWe received a request to reset your London Mapper password.\r\n\r\nClick the one-time link below (valid for 30 minutes):\r\n%s\r\n\r\nIf you didn't request this, you can safely ignore this email.\r\n",
		name,
		resetURL,
	)

	msg := strings.Join([]string{
		"From: London Mapper <" + from + ">",
		"To: " + toEmail,
		"Subject: " + subject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"",
		body,
	}, "\r\n")

	auth := smtp.PlainAuth("", s.cfg.SMTPUser, s.cfg.SMTPPass, s.cfg.SMTPHost)
	addr := s.cfg.SMTPHost + ":" + s.cfg.SMTPPort
	return smtp.SendMail(addr, auth, from, []string{toEmail}, []byte(msg))
}
